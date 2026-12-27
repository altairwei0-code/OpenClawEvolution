//! Desktop audio meter for the chat-history rail (W7-049).
//!
//! Captures the default render endpoint with WASAPI shared-mode loopback,
//! reduces every packet to a smoothed loudness envelope plus bass energy and
//! wakes the window thread at ~30 Hz. Raw samples never leave the process: no
//! audio is stored, logged or transmitted anywhere. When the host window is
//! covered/minimised the capture stream is stopped and the thread blocks, so
//! the meter costs nothing while it is not visible.
#![cfg(windows)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender, TryRecvError};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context};
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::Media::Audio::{
    eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator,
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
    WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetClientRect, GetForegroundWindow, IsIconic, IsWindowVisible, PostMessageW,
    WindowFromPoint, GA_ROOT,
};

/// Window message posted to the UI thread when a fresh meter frame is ready
/// (LPARAM unused; the UI thread reads the shared snapshot).
pub const WM_APP_AUDIO_LEVEL: u32 = 0x8000 + 45;

/// `OC_EVOLUTION_AUDIO_REACTIVE` (default on; `0`/`off`/`false` disables).
pub fn reactive_enabled() -> bool {
    match std::env::var("OC_EVOLUTION_AUDIO_REACTIVE") {
        Ok(v) => {
            let v = v.trim().to_ascii_lowercase();
            !(v == "0" || v == "off" || v == "false" || v == "no")
        }
        Err(_) => true,
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Frame {
    pub level: f32,
    pub low: f32,
    pub db: f32,
    pub seq: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Gate {
    pub active: bool,
    pub reason: &'static str,
}

#[derive(Default)]
struct Shared {
    seq: AtomicU64,
    level: AtomicU32,
    low: AtomicU32,
    db: AtomicU32,
    chunks: AtomicU64,
    errors: AtomicU64,
}

impl Shared {
    fn publish(&self, f: Frame) {
        self.level.store(f.level.to_bits(), Ordering::Relaxed);
        self.low.store(f.low.to_bits(), Ordering::Relaxed);
        self.db.store(f.db.to_bits(), Ordering::Relaxed);
        self.seq.fetch_add(1, Ordering::Release);
    }

    fn frame(&self) -> Frame {
        let seq = self.seq.load(Ordering::Acquire);
        Frame {
            level: f32::from_bits(self.level.load(Ordering::Relaxed)),
            low: f32::from_bits(self.low.load(Ordering::Relaxed)),
            db: f32::from_bits(self.db.load(Ordering::Relaxed)),
            seq,
        }
    }
}

enum Cmd {
    Active(bool),
    Quit,
}

/// UI-thread handle. Dropping it joins the audio thread.
pub struct Monitor {
    tx: Sender<Cmd>,
    shared: Arc<Shared>,
    join: Option<JoinHandle<()>>,
}

impl Monitor {
    pub fn start(hwnd: HWND) -> Monitor {
        let (tx, rx) = channel::<Cmd>();
        let shared = Arc::new(Shared::default());
        let thread_shared = shared.clone();
        let raw = hwnd.0 as isize;
        let join = thread::Builder::new()
            .name("oc-audio-meter".to_string())
            .spawn(move || worker(raw, thread_shared, rx))
            .ok();
        if join.is_none() {
            shared.errors.fetch_add(1, Ordering::Relaxed);
        }
        Monitor { tx, shared, join }
    }

    pub fn set_active(&self, on: bool) {
        let _ = self.tx.send(Cmd::Active(on));
    }

    pub fn frame(&self) -> Frame {
        self.shared.frame()
    }

    fn shutdown(&mut self) {
        let _ = self.tx.send(Cmd::Quit);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

impl Drop for Monitor {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// True when the OCE window is focused, or is visible, unminimised and mostly
/// unoccluded by other top-level windows.
pub fn evaluate_gate(hwnd: HWND) -> Gate {
    unsafe {
        if GetForegroundWindow() == hwnd {
            return Gate { active: true, reason: "focused" };
        }
        if !IsWindowVisible(hwnd).as_bool() {
            return Gate { active: false, reason: "hidden" };
        }
        if IsIconic(hwnd).as_bool() {
            return Gate { active: false, reason: "minimized" };
        }
    }
    if is_cloaked(hwnd) {
        return Gate { active: false, reason: "cloaked" };
    }
    let coverage = occlusion_coverage(hwnd);
    if coverage >= 0.7 {
        Gate { active: true, reason: "visible" }
    } else {
        Gate { active: false, reason: "covered" }
    }
}

fn is_cloaked(hwnd: HWND) -> bool {
    let mut cloaked: u32 = 0;
    let ok = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        )
    };
    ok.is_ok() && cloaked != 0
}

/// Share of a 4x4 inset grid over the client area whose top window (root
/// ancestor) is ours. 16 cheap `WindowFromPoint` probes, ~microseconds.
fn occlusion_coverage(hwnd: HWND) -> f32 {
    unsafe {
        let mut rc = RECT::default();
        if GetClientRect(hwnd, &mut rc).is_err() {
            return 0.0;
        }
        let w = rc.right - rc.left;
        let h = rc.bottom - rc.top;
        if w <= 0 || h <= 0 {
            return 0.0;
        }
        const N: i32 = 4;
        let mut hits = 0i32;
        for j in 0..N {
            for i in 0..N {
                let fx = rc.left as f32 + w as f32 * (0.12 + 0.76 * (i as f32 + 0.5) / N as f32);
                let fy = rc.top as f32 + h as f32 * (0.12 + 0.76 * (j as f32 + 0.5) / N as f32);
                let mut pt = POINT { x: fx as i32, y: fy as i32 };
                let _ = ClientToScreen(hwnd, &mut pt);
                let hit = WindowFromPoint(pt);
                if !hit.0.is_null() && GetAncestor(hit, GA_ROOT) == hwnd {
                    hits += 1;
                }
            }
        }
        hits as f32 / (N * N) as f32
    }
}

fn worker(hwnd_raw: isize, shared: Arc<Shared>, rx: Receiver<Cmd>) {
    let co = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let hwnd = HWND(hwnd_raw as *mut c_void);
    let mut running = false;

    'outer: loop {
        if !running {
            match rx.recv() {
                Ok(Cmd::Active(true)) => running = true,
                Ok(Cmd::Active(false)) => continue,
                Ok(Cmd::Quit) | Err(_) => break 'outer,
            }
        }

        let mut session = match Session::open() {
            Ok(s) => s,
            Err(_err) => {
                shared.errors.fetch_add(1, Ordering::Relaxed);
                let deadline = Instant::now() + Duration::from_millis(2500);
                loop {
                    match rx.try_recv() {
                        Ok(Cmd::Active(false)) => {
                            running = false;
                            break;
                        }
                        Ok(Cmd::Active(true)) => {}
                        Ok(Cmd::Quit) | Err(TryRecvError::Disconnected) => break 'outer,
                        Err(TryRecvError::Empty) => {}
                    }
                    if Instant::now() >= deadline {
                        break;
                    }
                    thread::sleep(Duration::from_millis(20));
                }
                if !running {
                    continue 'outer;
                }
                continue;
            }
        };

        let mut meter = Meter::new(session.rate, session.channels);
        let mut last_publish = Instant::now() - Duration::from_millis(100);
        let mut was_quiet = false;
        let mut rebuild = false;

        'session: loop {
            loop {
                match rx.try_recv() {
                    Ok(Cmd::Active(false)) => {
                        running = false;
                        break 'session;
                    }
                    Ok(Cmd::Active(true)) => {}
                    Ok(Cmd::Quit) => break 'outer,
                    Err(TryRecvError::Empty) => break,
                    Err(TryRecvError::Disconnected) => break 'outer,
                }
            }

            let started = Instant::now();
            match session.drain(&mut meter, &shared) {
                Ok(chunks) => {
                    shared.chunks.fetch_add(chunks as u64, Ordering::Relaxed);
                    if chunks == 0 {
                        // Loopback may stop delivering packets while the device is
                        // idle; let the envelope fall to silence in real time.
                        let dt = started.elapsed().max(Duration::from_millis(4));
                        meter.decay(dt);
                    }
                }
                Err(_) => {
                    shared.errors.fetch_add(1, Ordering::Relaxed);
                    rebuild = true;
                }
            }
            if rebuild {
                break 'session;
            }

            if last_publish.elapsed() >= Duration::from_millis(33) {
                last_publish = Instant::now();
                let mut f = meter.frame();
                f.seq = shared.seq.load(Ordering::Relaxed) + 1;
                let quiet = f.level < 0.002 && f.low < 0.002;
                if !(quiet && was_quiet) {
                    was_quiet = quiet;
                    shared.publish(f);
                    unsafe {
                        let _ = PostMessageW(Some(hwnd), WM_APP_AUDIO_LEVEL, WPARAM(0), LPARAM(0));
                    }
                }
            }
            thread::sleep(Duration::from_millis(8));
        }

        drop(session);
        if rebuild {
            thread::sleep(Duration::from_millis(400));
        }
    }

    if co.0 >= 0 {
        unsafe { CoUninitialize() };
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SampleKind {
    F32,
    I16,
    I24,
    I32,
}

struct FormatInfo {
    channels: u16,
    rate: u32,
    kind: SampleKind,
    block_align: u16,
}

struct Session {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    rate: u32,
    channels: u16,
    kind: SampleKind,
    block_align: u16,
    device_id: String,
    last_device_check: Instant,
}

impl Drop for Session {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

fn pwstr_to_string(raw: windows::core::PWSTR) -> String {
    if raw.0.is_null() {
        return String::new();
    }
    unsafe {
        let mut len = 0usize;
        while *raw.0.add(len) != 0 {
            len += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(raw.0, len));
        CoTaskMemFree(Some(raw.0 as *const c_void));
        s
    }
}

fn default_device_id() -> anyhow::Result<String> {
    unsafe {
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            .context("CoCreateInstance(MMDeviceEnumerator)")?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .context("GetDefaultAudioEndpoint(eRender)")?;
        let raw = device.GetId().context("IMMDevice::GetId")?;
        Ok(pwstr_to_string(raw))
    }
}

impl Session {
    fn open() -> anyhow::Result<Session> {
        unsafe {
            let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .context("CoCreateInstance(MMDeviceEnumerator)")?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .context("GetDefaultAudioEndpoint(eRender)")?;
            let device_id = pwstr_to_string(device.GetId().context("IMMDevice::GetId")?);
            let client: IAudioClient = device
                .Activate(CLSCTX_ALL, None)
                .context("IMMDevice::Activate(IAudioClient)")?;
            let mix = client.GetMixFormat().context("IAudioClient::GetMixFormat")?;
            if mix.is_null() {
                return Err(anyhow!("GetMixFormat returned null"));
            }
            let info = match parse_mix_format(mix) {
                Ok(info) => info,
                Err(err) => {
                    CoTaskMemFree(Some(mix as *const c_void));
                    return Err(err);
                }
            };
            // Shared loopback: request a 100 ms buffer, engine period 0.
            let init = client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                1_000_000, // 100 ms in 100-ns units
                0,
                mix,
                None,
            );
            CoTaskMemFree(Some(mix as *const c_void));
            init.context("IAudioClient::Initialize(loopback)")?;
            let capture: IAudioCaptureClient = client
                .GetService()
                .context("IAudioClient::GetService(IAudioCaptureClient)")?;
            client.Start().context("IAudioClient::Start")?;
            Ok(Session {
                client,
                capture,
                rate: info.rate,
                channels: info.channels,
                kind: info.kind,
                block_align: info.block_align,
                device_id,
                last_device_check: Instant::now(),
            })
        }
    }

    fn drain(&mut self, meter: &mut Meter, _shared: &Shared) -> anyhow::Result<u32> {
        let mut chunks = 0u32;
        loop {
            let next = unsafe { self.capture.GetNextPacketSize() }.context("GetNextPacketSize")?;
            if next == 0 {
                break;
            }
            let mut data: *mut u8 = std::ptr::null_mut();
            let mut frames: u32 = 0;
            let mut flags: u32 = 0;
            unsafe { self.capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None) }
                .context("IAudioCaptureClient::GetBuffer")?;
            if frames > 0 {
                let silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 || data.is_null();
                if silent {
                    meter.push_silence(frames);
                } else {
                    meter.push_samples(data, frames, self.kind, self.block_align, self.channels);
                }
            }
            unsafe { self.capture.ReleaseBuffer(frames) }.context("ReleaseBuffer")?;
            chunks += 1;
            if chunks > 4096 {
                break;
            }
        }
        if self.last_device_check.elapsed() >= Duration::from_secs(2) {
            self.last_device_check = Instant::now();
            if let Ok(current) = default_device_id() {
                if !current.is_empty() && !self.device_id.is_empty() && current != self.device_id {
                    return Err(anyhow!("default render device changed"));
                }
            }
        }
        Ok(chunks)
    }
}

unsafe fn parse_mix_format(p: *const WAVEFORMATEX) -> anyhow::Result<FormatInfo> {
    let base: WAVEFORMATEX = std::ptr::read_unaligned(p);
    let tag = base.wFormatTag;
    let mut effective = tag;
    if tag == 0xFFFE {
        let ext: WAVEFORMATEXTENSIBLE = std::ptr::read_unaligned(p as *const WAVEFORMATEXTENSIBLE);
        effective = ext.SubFormat.data1 as u16;
    }
    let bits = base.wBitsPerSample;
    let kind = match (effective, bits) {
        (3, 32) => SampleKind::F32,
        (1, 16) => SampleKind::I16,
        (1, 24) => SampleKind::I24,
        (1, 32) => SampleKind::I32,
        _ => {
            return Err(anyhow!(
                "unsupported mix format tag={tag} effective={effective} bits={bits}"
            ))
        }
    };
    if base.nChannels == 0 || base.nSamplesPerSec == 0 || base.nBlockAlign == 0 {
        return Err(anyhow!("invalid mix format"));
    }
    Ok(FormatInfo {
        channels: base.nChannels,
        rate: base.nSamplesPerSec,
        kind,
        block_align: base.nBlockAlign,
    })
}

unsafe fn read_sample(p: *const u8, kind: SampleKind) -> f32 {
    match kind {
        SampleKind::F32 => f32::from_le_bytes([*p, *p.add(1), *p.add(2), *p.add(3)]),
        SampleKind::I16 => i16::from_le_bytes([*p, *p.add(1)]) as f32 / 32768.0,
        SampleKind::I24 => {
            let b0 = *p as i32;
            let b1 = *p.add(1) as i32;
            let b2 = *p.add(2) as i8 as i32;
            ((b0 | (b1 << 8) | (b2 << 16)) as f32) / 8_388_608.0
        }
        SampleKind::I32 => {
            i32::from_le_bytes([*p, *p.add(1), *p.add(2), *p.add(3)]) as f32 / 2_147_483_648.0
        }
    }
}

struct Meter {
    rate: f32,
    lp_a: f32,
    lp: f32,
    level: f32,
    low: f32,
    db: f32,
}

impl Meter {
    fn new(rate: u32, _channels: u16) -> Meter {
        let rate = rate.max(8000) as f32;
        let lp_a = 1.0 - (-2.0 * std::f32::consts::PI * 150.0 / rate).exp();
        Meter {
            rate,
            lp_a,
            lp: 0.0,
            level: 0.0,
            low: 0.0,
            db: -120.0,
        }
    }

    fn push_silence(&mut self, frames: u32) {
        let dt = frames as f32 / self.rate;
        self.apply(dt, 0.0, 0.0);
    }

    fn decay(&mut self, dt: Duration) {
        self.apply(dt.as_secs_f32().min(0.1), 0.0, 0.0);
    }

    fn push_samples(
        &mut self,
        data: *const u8,
        frames: u32,
        kind: SampleKind,
        block_align: u16,
        channels: u16,
    ) {
        if frames == 0 || channels == 0 || block_align == 0 {
            return;
        }
        let ch = channels as usize;
        let frames_n = frames as usize;
        let step = block_align as usize;
        let sample_bytes = step / ch;
        let mut sum_sq = 0.0f64;
        let mut low_sq = 0.0f32;
        for f in 0..frames_n {
            let base = unsafe { data.add(f * step) };
            let mut acc = 0.0f32;
            for c in 0..ch {
                acc += unsafe { read_sample(base.add(c * sample_bytes), kind) };
            }
            let x = acc / ch as f32;
            self.lp += self.lp_a * (x - self.lp);
            sum_sq += (x * x) as f64;
            low_sq += self.lp * self.lp;
        }
        let rms = (sum_sq / frames_n as f64).sqrt() as f32;
        let bass_rms = (low_sq / frames_n as f32).sqrt();
        let dt = frames_n as f32 / self.rate;
        self.apply(dt, rms, bass_rms);
    }

    fn apply(&mut self, dt: f32, rms: f32, bass_rms: f32) {
        if dt <= 0.0 {
            return;
        }
        let db = 20.0 * rms.max(1e-7).log10();
        let target = (((db + 58.0) / 55.0).clamp(0.0, 1.0)).powf(1.5);
        let bass_db = 20.0 * bass_rms.max(1e-7).log10();
        let low_target = (((bass_db + 55.0) / 45.0).clamp(0.0, 1.0)).powf(1.4);
        // Attack ~35 ms, release ~420 ms (VU-meter feel; avoids sudden drops).
        let k = if target > self.level {
            1.0 - (-dt / 0.035).exp()
        } else {
            1.0 - (-dt / 0.42).exp()
        };
        self.level += (target - self.level) * k;
        let kl = if low_target > self.low {
            1.0 - (-dt / 0.035).exp()
        } else {
            1.0 - (-dt / 0.42).exp()
        };
        self.low += (low_target - self.low) * kl;
        self.db = db;
    }

    fn frame(&self) -> Frame {
        Frame {
            level: self.level.clamp(0.0, 1.0),
            low: self.low.clamp(0.0, 1.0),
            db: self.db,
            seq: 0,
        }
    }
}

/// `--audio-selftest-ms <ms>`: measure the default endpoint for a while and
/// print a JSON summary (used to verify loopback capture without the UI).
pub fn selftest(ms: u64) -> i32 {
    let ms = ms.clamp(300, 15_000);
    let co = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let started = Instant::now();
    let result: anyhow::Result<serde_json::Value> = (|| {
        let mut session = Session::open()?;
        let mut meter = Meter::new(session.rate, session.channels);
        let shared = Shared::default();
        let mut chunks = 0u32;
        let mut max_db = -120.0f32;
        let mut max_level = 0.0f32;
        let deadline = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < deadline {
            chunks += session.drain(&mut meter, &shared)?;
            let f = meter.frame();
            if f.db > max_db {
                max_db = f.db;
            }
            if f.level > max_level {
                max_level = f.level;
            }
            thread::sleep(Duration::from_millis(8));
        }
        Ok(serde_json::json!({
            "ok": true,
            "elapsedMs": started.elapsed().as_millis() as u64,
            "rate": session.rate,
            "channels": session.channels,
            "blockAlign": session.block_align,
            "chunks": chunks,
            "maxDb": (max_db * 10.0).round() / 10.0,
            "maxLevel": (max_level * 1000.0).round() / 1000.0,
            "silent": max_db < -60.0,
            "error": null,
        }))
    })();
    let out = match result {
        Ok(v) => v,
        Err(err) => serde_json::json!({
            "ok": false,
            "elapsedMs": started.elapsed().as_millis() as u64,
            "error": format!("{err:#}"),
        }),
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
    if co.0 >= 0 {
        unsafe { CoUninitialize() };
    }
    if out.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
        0
    } else {
        1
    }
}
