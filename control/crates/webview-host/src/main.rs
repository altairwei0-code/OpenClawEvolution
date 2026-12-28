#![cfg_attr(windows, windows_subsystem = "windows")]

mod support;
#[cfg(windows)]
mod audio;
#[cfg(windows)]
mod notify;
#[cfg(windows)]
mod tray;

use anyhow::Result;
use support::*;

#[cfg(windows)]
fn apply_exe_update_args(args: &[String], idx: usize) -> i32 {
    use std::time::{Duration, Instant};
    let target = match args.get(idx + 1) {
        Some(t) if !t.trim().is_empty() => t.clone(),
        _ => return 2,
    };
    let src = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => return 3,
    };
    let deadline = Instant::now() + Duration::from_secs(90);
    loop {
        // Copying over the running host fails (sharing violation) until it exits.
        if std::fs::copy(&src, &target).is_ok() {
            let _ = std::process::Command::new(&target).spawn();
            return 0;
        }
        if Instant::now() > deadline {
            return 1;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Helper for MyDockFinder icon refresh: wait for the old host process to exit,
/// then start a fresh host process (new process = new dock cache entry).
#[cfg(windows)]
fn relaunch_after_args(args: &[String], idx: usize) -> i32 {
    use std::time::Duration;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};
    let pid: u32 = match args.get(idx + 1).and_then(|s| s.trim().parse::<u32>().ok()) {
        Some(p) if p > 0 => p,
        _ => return 2,
    };
    let mut waited = false;
    unsafe {
        if let Ok(handle) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            let _ = WaitForSingleObject(handle, 15_000);
            let _ = CloseHandle(handle);
            waited = true;
        }
    }
    if !waited {
        std::thread::sleep(Duration::from_millis(400));
    }
    let exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => return 3,
    };
    let mut cmd = std::process::Command::new(&exe);
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir);
    }
    match cmd.spawn() {
        Ok(_) => 0,
        Err(_) => 1,
    }
}

fn main() {
    let raw_args: Vec<String> = std::env::args().collect();
    if let Some(i) = raw_args.iter().position(|a| a == "--relaunch-after") {
        #[cfg(windows)]
        std::process::exit(relaunch_after_args(&raw_args, i));
        #[cfg(not(windows))]
        std::process::exit(2);
    }
    if let Some(i) = raw_args.iter().position(|a| a == "--apply-update") {
        #[cfg(windows)]
        std::process::exit(apply_exe_update_args(&raw_args, i));
        #[cfg(not(windows))]
        std::process::exit(2);
    }
    match run() {
        Ok(code) => std::process::exit(code),
        Err(err) => {
            eprintln!("webview-host: error: {err:#}");
            std::process::exit(2);
        }
    }
}

fn run() -> Result<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cli = parse_cli(args)?;
    if cli.help {
        print!("{}", usage());
        return Ok(0);
    }
    if cli.version {
        println!(
            "openclaw-webview-host {} ({})",
            env!("CARGO_PKG_VERSION"),
            REVISION
        );
        return Ok(0);
    }
    if cli.selftest {
        return run_selftest(&cli);
    }
    if let Some(path) = &cli.verify_manifest {
        let text = std::fs::read_to_string(path)
            .map_err(|e| anyhow::anyhow!("cannot read manifest {}: {e}", path.display()))?;
        let v: serde_json::Value = serde_json::from_str(&text)
            .map_err(|e| anyhow::anyhow!("manifest {} is not valid JSON: {e}", path.display()))?;
        return match support::verify_release_manifest(&v) {
            Ok(()) => {
                println!("{{\"ok\":true}}");
                Ok(0)
            }
            Err(e) => {
                eprintln!("manifest rejected: {e}");
                Ok(1)
            }
        };
    }
    if cli.audio_selftest_ms > 0 {
        #[cfg(windows)]
        {
            return Ok(audio::selftest(cli.audio_selftest_ms));
        }
        #[cfg(not(windows))]
        {
            eprintln!("audio selftest requires Windows");
            return Ok(2);
        }
    }

    #[cfg(windows)]
    {
        return windows_host::run(cli);
    }
    #[cfg(not(windows))]
    {
        let _ = cli;
        eprintln!("openclaw-webview-host: the WebView2 host runs on Windows only; use --selftest on Linux.");
        Ok(2)
    }
}

fn run_selftest(cli: &Cli) -> Result<i32> {
    let mut checks = Vec::new();
    let mut ok = true;
    let mut check = |name: &str, pass: bool, detail: String| {
        if !pass {
            ok = false;
        }
        checks.push(serde_json::json!({
            "name": name,
            "pass": pass,
            "detail": detail,
        }));
    };

    let redacted = redact_url("http://127.0.0.1:18789/chat?token=secret#bootstrapToken=abc");
    check(
        "redact_url",
        redacted == "http://127.0.0.1:18789/chat",
        format!("redacted={redacted}"),
    );

    let origin = url_origin("http://127.0.0.1:18789/?token=secret").unwrap_or_default();
    check(
        "url_origin",
        origin == "http://127.0.0.1:18789",
        format!("origin={origin}"),
    );

    let webui_root = find_webui_root(cli.webui_root.as_deref());
    let (root_ok, root_detail) = match &webui_root {
        Some(root) => {
            let idx = root.join("index.html");
            let text = std::fs::read_to_string(&idx).unwrap_or_default();
            let (count, bytes) = count_files(root);
            let pass = text.contains("OPENCLAW_CONTROL_UI_BUILD_INFO")
                && text.contains("openclaw-app")
                && text.contains("/assets/");
            (
                pass,
                format!(
                    "root={} index_bytes={} files={} bytes={}",
                    root.display(),
                    text.len(),
                    count,
                    bytes
                ),
            )
        }
        None => (false, "webui/dist not found".to_string()),
    };
    check("local_webui_baseline", root_ok, root_detail);

    let toast = toast_xml("简 & <Jane>", "回复 \"完成\" & <ok>", false);
    let toast_ok = toast.contains("&amp;")
        && toast.contains("&lt;Jane&gt;")
        && toast.contains("&quot;完成&quot;")
        && toast.contains("ToastGeneric");
    check(
        "notify_toast_xml",
        toast_ok,
        format!("bytes={} aumid={}", toast.len(), support::aumid()),
    );

    let overlay = include_str!("../../../../webui/overlay/evolution.js");
    let overlay_ok = overlay.contains("window.__OC_EVOLUTION_UI__")
        && overlay.contains("chrome.webview.postMessage")
        && overlay.contains("addEventListener(\"message\"")
        && overlay.contains("type: \"ping\"")
        && overlay.contains("data-oc-evolution-ui")
        && overlay.contains("__OC_WINDOW_LAYOUT__")
        && overlay.contains("windowChrome")
        && overlay.contains("window-icon-set")
        && overlay.contains("type: \"notify\"")
        && overlay.contains("notify-status")
        && overlay.contains("audio-level")
        && overlay.contains("audio-state")
        && overlay.contains("oc-audio-rail-style")
        && overlay.contains("data-oc-audio")
        && overlay.contains("oc-crisp-overlay-style");
    check(
        "overlay_bridge_script",
        overlay_ok,
        format!("bytes={} revision={REVISION}", overlay.len()),
    );

    let config_path = cli
                .config
                .clone()
                .or_else(support::config_override)
                .or_else(default_config_path);
    let config_ok = match &config_path {
        Some(path) if path.is_file() => match read_config_url(path) {
            Ok(url) => {
                let redacted = redact_url(&url);
                let pass = url.starts_with("http://") || url.starts_with("https://");
                (pass, format!("config={} url={}", path.display(), redacted))
            }
            Err(err) => (false, format!("config={} error={err}", path.display())),
        },
        Some(path) => (false, format!("config={} not found", path.display())),
        None => (false, "APPDATA not available; pass --config".to_string()),
    };
    check("dashboard_config_readable", config_ok.0, config_ok.1);

    {
        use base64::Engine as _;
        use ed25519_dalek::Signer as _;
        let mut m = serde_json::json!({
            "app": "w7b-webview-90",
            "data": "2026.12.21",
            "appUrl": "https://example.invalid/OpenClawEvolution-win64.zip",
            "dataUrl": "https://example.invalid/OpenClawEvolution-data.zip",
            "appSha256": "a".repeat(64),
            "dataSha256": "b".repeat(64),
            "notes": ""
        });
        let payload = support::release_manifest_payload(&m).unwrap_or_default();
        let sk = ed25519_dalek::SigningKey::from_bytes(&[0x42u8; 32]);
        let sig = sk.sign(payload.as_bytes());
        m["sig"] = serde_json::Value::String(
            base64::engine::general_purpose::STANDARD.encode(sig.to_bytes()),
        );
        let pk_hex: String = sk
            .verifying_key()
            .as_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let good = support::verify_release_manifest_with_key(&m, &pk_hex).is_ok();
        let mut tampered = m.clone();
        tampered["appSha256"] = serde_json::Value::String("0".repeat(64));
        let tamper_rejected =
            support::verify_release_manifest_with_key(&tampered, &pk_hex).is_err();
        let wrong_key_rejected = support::verify_release_manifest(&m).is_err();
        check(
            "manifest_signature",
            good && tamper_rejected && wrong_key_rejected,
            format!(
                "good={good} tamper_rejected={tamper_rejected} wrong_key_rejected={wrong_key_rejected}"
            ),
        );
    }

    #[cfg(windows)]
    {
        let roundtrip = support::dpapi_protect(b"oce-selftest-token")
            .and_then(|blob| support::dpapi_unprotect(&blob))
            .map(|plain| plain == b"oce-selftest-token")
            .unwrap_or(false);
        check(
            "dpapi_roundtrip",
            roundtrip,
            "CryptProtectData/CryptUnprotectData".to_string(),
        );
    }

    let summary = serde_json::json!({
        "ok": ok,
        "host": "rust-webview-host",
        "version": env!("CARGO_PKG_VERSION"),
        "revision": REVISION,
        "checks": checks,
    });
    println!("{}", serde_json::to_string_pretty(&summary)?);
    Ok(if ok { 0 } else { 1 })
}

#[cfg(windows)]
mod windows_host {
    use super::*;
    use anyhow::{anyhow, Context};
    use raw_window_handle::{
        HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle,
    };
    use std::cell::RefCell;
    use std::ffi::OsStr;
    use std::mem::size_of;
    use std::num::NonZeroIsize;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::rc::Rc;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{
        take_pwstr, CapturePreviewCompletedHandler, ExecuteScriptCompletedHandler,
        TrySuspendCompletedHandler, WebResourceRequestedEventHandler,
    };
    use windows::core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{
        COLORREF, HGLOBAL, HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM,
    };
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWM_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
        DWMWCP_ROUND,
    };
    use windows::Win32::Graphics::Gdi::{
        CreateSolidBrush, GetMonitorInfoW, MonitorFromRect, MonitorFromWindow, UpdateWindow,
        MONITORINFO, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTONULL,
    };
    use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
        STATFLAG_NONAME, STATSTG,
        STREAM_SEEK_SET,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::HiDpi::{
        GetDpiForWindow, GetSystemMetricsForDpi, SetProcessDpiAwarenessContext,
        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use std::sync::atomic::{AtomicU32, Ordering};
    use windows::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture;
    use windows::Win32::UI::Shell::{ITaskbarList, SHCreateMemStream, TaskbarList};
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
    use super::tray;
    use windows::Win32::UI::WindowsAndMessaging::*;
    use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

    const WINDOW_CLASS: &str = "OpenClawEvolutionWebViewHost";
    const WINDOW_TITLE: &str = "OpenClaw Evolution";
    const WM_APP_WINDOW_STATE: u32 = 0x8000 + 42;
    const WM_APP_QUOTA_RESULT: u32 = 0x8000 + 44; // 43 is notify::WM_APP_NOTIFY_ACTIVATE
    // 45 is audio::WM_APP_AUDIO_LEVEL (posted by the audio meter thread).
    const AUDIO_GATE_TIMER_ID: usize = 0x0C0A;
    const ICON_REFRESH_TIMER_ID: usize = 0x0C0B;
    const ICON_RELAUNCH_TIMER_ID: usize = 0x0C0C;
    const WM_APP_UPDATE_RESULT: u32 = 0x8000 + 48;
    static UPDATE_RESULT: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
    static UPDATE_MANIFEST: std::sync::Mutex<Option<serde_json::Value>> = std::sync::Mutex::new(None);
    static UPDATE_USER_DIR: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);
    static ACTIVE_HWND_FOR_UPDATE: std::sync::Mutex<Option<isize>> = std::sync::Mutex::new(None);

    // Holder for the next async provider-quota reply (UI thread drains it from
    // WM_APP_QUOTA_RESULT, worker thread fills it before posting the message).
    static QUOTA_RESULT: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

    // Close-button behaviour and tray state (W7-077). Close-to-tray hides the
    // window instead of exiting; the tray icon restores it or quits for real.
    static CLOSE_TO_TRAY: std::sync::atomic::AtomicBool =
        std::sync::atomic::AtomicBool::new(false);
    static FORCE_QUIT: std::sync::atomic::AtomicBool =
        std::sync::atomic::AtomicBool::new(false);
    static OFFSCREEN_MODE: std::sync::atomic::AtomicBool =
        std::sync::atomic::AtomicBool::new(false);

    /// Real quit path (tray menu): bypass the close-to-tray hide.
    pub fn request_quit(hwnd: HWND) {
        use std::sync::atomic::Ordering as AtOrdering;
        FORCE_QUIT.store(true, AtOrdering::SeqCst);
        let _ = unsafe { PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) };
    }


    fn prefs_file_path() -> Option<PathBuf> {
        UPDATE_USER_DIR
            .lock()
            .ok()
            .and_then(|s| s.clone())
            .map(|d| close_prefs_path(&d))
    }

    /// Remembered window placement: { left, top, width, height, maximized } in
    /// physical pixels inside prefs.json. Offscreen/test runs never read or
    /// write it, so smoke tests can't clobber the user's real geometry.
    fn load_window_geometry() -> Option<(i32, i32, i32, i32, bool)> {
        if OFFSCREEN_MODE.load(Ordering::Relaxed) {
            return None;
        }
        let path = prefs_file_path()?;
        let text = std::fs::read_to_string(&path).ok()?;
        let v: serde_json::Value = serde_json::from_str(&text).ok()?;
        let w = v.get("window")?;
        let left = w.get("left")?.as_i64()? as i32;
        let top = w.get("top")?.as_i64()? as i32;
        let width = w.get("width")?.as_i64()? as i32;
        let height = w.get("height")?.as_i64()? as i32;
        if width < 320 || height < 240 || width > 16000 || height > 16000 {
            return None;
        }
        let maximized = w.get("maximized").and_then(|x| x.as_bool()).unwrap_or(false);
        Some((left, top, width, height, maximized))
    }

    fn save_window_geometry(hwnd: HWND) {
        if OFFSCREEN_MODE.load(Ordering::Relaxed) {
            return;
        }
        let iconic = unsafe { IsIconic(hwnd) }.as_bool();
        let zoomed = unsafe { IsZoomed(hwnd) }.as_bool();
        let mut rect = RECT::default();
        let mut ok = false;
        if !iconic && !zoomed {
            if unsafe { GetWindowRect(hwnd, &mut rect) }.is_ok() {
                LAST_NORMAL_RECT.with(|c| c.set(Some(rect)));
                ok = true;
            }
        }
        if !ok {
            if let Some(r) = LAST_NORMAL_RECT.with(|c| c.get()) {
                rect = r;
                ok = true;
            }
        }
        if !ok {
            return;
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width < 320 || height < 240 {
            return;
        }
        let maximized = zoomed || (iconic && LAST_MAXIMIZED.with(|c| c.get()).unwrap_or(false));
        let Some(path) = prefs_file_path() else { return };
        let mut obj = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        obj.insert(
            "window".to_string(),
            serde_json::json!({
                "left": rect.left,
                "top": rect.top,
                "width": width,
                "height": height,
                "maximized": maximized
            }),
        );
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(&path, serde_json::Value::Object(obj).to_string());
    }
    fn close_mode_str() -> &'static str {
        use std::sync::atomic::Ordering as AtOrdering;
        if CLOSE_TO_TRAY.load(AtOrdering::Relaxed) { "tray" } else { "exit" }
    }

    fn close_prefs_path(dir: &Path) -> PathBuf {
        dir.join("prefs.json")
    }

    fn load_close_prefs(dir: &Path) {
        use std::sync::atomic::Ordering as AtOrdering;
        let mut mode = std::env::var("OC_EVOLUTION_CLOSE_MODE")
            .map(|v| v.trim().eq_ignore_ascii_case("tray"))
            .unwrap_or(false);
        if let Ok(text) = std::fs::read_to_string(close_prefs_path(dir)) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(b) = v.get("closeToTray").and_then(|x| x.as_bool()) {
                    mode = b;
                }
            }
        }
        CLOSE_TO_TRAY.store(mode, AtOrdering::SeqCst);
    }

    fn save_close_prefs(dir: &Path, to_tray: bool) {
        let path = close_prefs_path(dir);
        let mut obj = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        obj.insert("closeToTray".to_string(), serde_json::Value::Bool(to_tray));
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(&path, serde_json::Value::Object(obj).to_string());
    }

    thread_local! {
        // WebView2 controller owned by the UI thread. `WM_SIZE` must keep the
        // WebView bounds equal to the whole client rect, otherwise resizing or
        // maximizing leaves black bands around a fixed-size webview.
        static ACTIVE_CONTROLLER: RefCell<Option<ICoreWebView2Controller>> =
            const { RefCell::new(None) };
        static ACTIVE_WEBVIEW: RefCell<Option<ICoreWebView2>> = const { RefCell::new(None) };
        static LAST_MAXIMIZED: std::cell::Cell<Option<bool>> = const { std::cell::Cell::new(None) };
        // Last normal (non-maximized, non-minimized) window rect, physical pixels.
        static LAST_NORMAL_RECT: std::cell::Cell<Option<RECT>> = const { std::cell::Cell::new(None) };
        // Desktop-audio-reactive rail (W7-049): meter handle, last gate state
        // and last frame seq handled, all owned by the UI thread.
        static AUDIO_MONITOR: RefCell<Option<audio::Monitor>> = const { RefCell::new(None) };
        static AUDIO_GATE: RefCell<Option<audio::Gate>> = const { RefCell::new(None) };
        static AUDIO_LAST_SEQ: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
        // WebUI root currently served (bundled webui/dist or a downloaded data pack).
        static ACTIVE_WEBUI_ROOT: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
        static ACTIVE_DATA_VERSION: RefCell<String> = RefCell::new(String::new());
        // Tray-hide suspension state: TrySuspendAsync succeeded (Resume needed).
        static WEBVIEW_SUSPENDED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    /// Hidden-to-tray / shown transitions: drop the renderer to WebView2's Low
    /// memory target, hide the controller and TrySuspendAsync (Chromium releases
    /// renderer memory and stops timers); reverse on show. No-op on old Runtime
    /// versions where the interfaces are unavailable.
    fn set_webview_active(active: bool) {
        ACTIVE_CONTROLLER.with(|slot| {
            if let Some(c) = slot.borrow().clone() {
                let _ = unsafe { c.SetIsVisible(active) };
            }
        });
        ACTIVE_WEBVIEW.with(|slot| {
            let Some(wv) = slot.borrow().clone() else { return };
            if let Ok(w19) = wv.cast::<ICoreWebView2_19>() {
                let level = COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL(if active { 0 } else { 1 });
                let _ = unsafe { w19.SetMemoryUsageTargetLevel(level) };
            }
            if let Ok(w3) = wv.cast::<ICoreWebView2_3>() {
                if active {
                    if WEBVIEW_SUSPENDED.with(|s| s.replace(false)) {
                        let _ = unsafe { w3.Resume() };
                    }
                } else {
                    let handler = TrySuspendCompletedHandler::create(Box::new(move |_hr, ok| {
                        if ok {
                            WEBVIEW_SUSPENDED.with(|s| s.set(true));
                        }
                        Ok(())
                    }));
                    let _ = unsafe { w3.TrySuspend(&handler) };
                }
            }
        });
    }

    fn post_audio_state(webview: &ICoreWebView2, gate: audio::Gate) {
        let payload = serde_json::json!({
            "type": "audio-state",
            "active": gate.active,
            "reason": gate.reason,
        })
        .to_string();
        let text = HSTRING::from(payload);
        let _ = unsafe { webview.PostWebMessageAsJson(PCWSTR(text.as_ptr())) };
    }

    /// Re-evaluate "focused or topmost unoccluded" and only react on change.
    fn audio_refresh_gate(hwnd: HWND) {
        let gate = audio::evaluate_gate(hwnd);
        let changed = AUDIO_GATE.with(|cell| {
            let mut cur = cell.borrow_mut();
            if *cur == Some(gate) {
                false
            } else {
                *cur = Some(gate);
                true
            }
        });
        if !changed {
            return;
        }
        AUDIO_MONITOR.with(|slot| {
            if let Some(monitor) = slot.borrow().as_ref() {
                monitor.set_active(gate.active);
            }
        });
        ACTIVE_WEBVIEW.with(|slot| {
            if let Some(webview) = slot.borrow().as_ref() {
                post_audio_state(webview, gate);
            }
        });
    }

    fn wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    /// Fetch the OpenCode Go subscription usage with the system `curl.exe`
    /// (no shell, key passed on stdin, hidden console). The page's CSP only
    /// allows `connect-src 'self'`, so the webview cannot call opencode.ai directly.
    fn fetch_opencode_usage_curl(id: &str, key: &str) -> String {
        let key = key.trim();
        let fail = |msg: &str, status: u16| {
            serde_json::json!({
                "type": "opencode-usage",
                "id": id,
                "ok": false,
                "status": status,
                "body": "",
                "error": msg,
            })
            .to_string()
        };
        if key.is_empty() {
            return fail("empty key", 0);
        }
        let curl = std::env::var("SystemRoot")
            .map(|r| format!("{r}\\System32\\curl.exe"))
            .unwrap_or_else(|_| "curl.exe".to_string());
        let mut cmd = std::process::Command::new(curl);
        cmd.args(["-sS", "-m", "20", "-K", "-", "-w", "\\n%{http_code}"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        cmd.stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(err) => return fail(&format!("curl spawn failed: {err}"), 0),
        };
        let config = format!(
            "url = \"https://opencode.ai/inference/go/v1/usage\"\nheader = \"Authorization: Bearer {}\"\nheader = \"Accept: application/json\"\n",
            key.replace('"', "").replace(['\r', '\n'], "")
        );
        if let Some(mut stdin) = child.stdin.take() {
            use std::io::Write;
            let _ = stdin.write_all(config.as_bytes());
        }
        let output = match child.wait_with_output() {
            Ok(output) => output,
            Err(err) => return fail(&format!("curl wait failed: {err}"), 0),
        };
        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if !output.status.success() && stdout.trim().is_empty() {
            return fail(if stderr.is_empty() { "curl failed" } else { &stderr }, 0);
        }
        let (body, status) = match stdout.rsplit_once('\n') {
            Some((body, code)) => (
                body.to_string(),
                code.trim().parse::<u16>().unwrap_or(0),
            ),
            None => (stdout, 0),
        };
        serde_json::json!({
            "type": "opencode-usage",
            "id": id,
            "ok": true,
            "status": status,
            "body": body,
            "error": if output.status.success() { "" } else { &stderr },
        })
        .to_string()
    }

    // ===== In-app update: check release manifest, apply data pack / new exe =====
    fn update_token() -> String {
        if let Ok(t) = std::env::var("OC_EVOLUTION_UPDATE_TOKEN") {
            let t = t.trim().to_string();
            if !t.is_empty() {
                return t;
            }
        }
        if let Some(dir) = support::roaming_dir() {
            let path = dir.join("OpenClawEvolution").join("update.json");
            if let Ok(text) = std::fs::read_to_string(&path) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(enc) = v.get("tokenEnc").and_then(|x| x.as_str()) {
                        use base64::Engine as _;
                        if let Ok(raw) = base64::engine::general_purpose::STANDARD.decode(enc.trim()) {
                            if let Ok(plain) = support::dpapi_unprotect(&raw) {
                                if let Ok(t) = String::from_utf8(plain) {
                                    return t.trim().to_string();
                                }
                            }
                        }
                    }
                    // Legacy plaintext token; re-saved encrypted next time.
                    if let Some(t) = v.get("token").and_then(|x| x.as_str()) {
                        return t.trim().to_string();
                    }
                }
            }
        }
        String::new()
    }

    fn save_update_token(token: &str) {
        if let Some(dir) = support::roaming_dir() {
            let dir = dir.join("OpenClawEvolution");
            let _ = std::fs::create_dir_all(&dir);
            let path = dir.join("update.json");
            let token = token.trim();
            let payload = if token.is_empty() {
                serde_json::json!({})
            } else {
                use base64::Engine as _;
                match support::dpapi_protect(token.as_bytes()) {
                    Ok(blob) => serde_json::json!({
                        "tokenEnc": base64::engine::general_purpose::STANDARD.encode(blob)
                    }),
                    Err(_) => return, // never fall back to plaintext on disk
                }
            };
            let _ = std::fs::write(path, payload.to_string());
        }
    }

    fn update_feed() -> String {
        std::env::var("OC_EVOLUTION_UPDATE_FEED")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| {
                "https://api.github.com/repos/altairwei0-code/OpenClawEvolution/releases/latest".to_string()
            })
    }

    fn hidden_cmd(program: &str) -> std::process::Command {
        let mut cmd = std::process::Command::new(program);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        cmd
    }

    fn curl_get(url: &str, token: &str, timeout_s: u32) -> Result<Vec<u8>, String> {
        let curl = std::env::var("SystemRoot")
            .map(|r| format!("{r}\\System32\\curl.exe"))
            .unwrap_or_else(|_| "curl.exe".to_string());
        let mut cmd = hidden_cmd(&curl);
        cmd.args(["-sS", "-L", "-m", &timeout_s.to_string(), "-K", "-"]);
        cmd.stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("curl spawn failed: {e}"))?;
        let mut cfg = format!(
            "url = \"{}\"\nheader = \"User-Agent: OpenClawEvolution\"\nheader = \"Accept: application/vnd.github+json\"\n",
            url.replace('"', "")
        );
        if !token.is_empty() {
            cfg.push_str(&format!(
                "header = \"Authorization: Bearer {}\"\n",
                token.replace('"', "").replace(['\r', '\n'], "")
            ));
        }
        if let Some(mut stdin) = child.stdin.take() {
            use std::io::Write;
            let _ = stdin.write_all(cfg.as_bytes());
        }
        let output = child.wait_with_output().map_err(|e| format!("curl wait failed: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() { "curl failed".to_string() } else { stderr });
        }
        Ok(output.stdout)
    }

    fn curl_download(url: &str, token: &str, dest: &Path, timeout_s: u32) -> Result<(), String> {
        let curl = std::env::var("SystemRoot")
            .map(|r| format!("{r}\\System32\\curl.exe"))
            .unwrap_or_else(|_| "curl.exe".to_string());
        let mut cmd = hidden_cmd(&curl);
        cmd.args([
            "-sS", "-L", "-m", &timeout_s.to_string(), "-K", "-",
            "-o", &dest.to_string_lossy(), "-w", "\n%{http_code}",
        ]);
        cmd.stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("curl spawn failed: {e}"))?;
        let mut cfg = format!("url = \"{}\"\n", url.replace('"', ""));
        if !token.is_empty() {
            cfg.push_str(&format!(
                "header = \"Authorization: Bearer {}\"\n",
                token.replace('"', "").replace(['\r', '\n'], "")
            ));
        }
        if let Some(mut stdin) = child.stdin.take() {
            use std::io::Write;
            let _ = stdin.write_all(cfg.as_bytes());
        }
        let output = child.wait_with_output().map_err(|e| format!("curl wait failed: {e}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let code = stdout.rsplit('\n').next().unwrap_or("").trim().to_string();
        if code.starts_with('2') && dest.is_file() {
            Ok(())
        } else {
            Err(format!("download http {} {}", code, String::from_utf8_lossy(&output.stderr).trim()))
        }
    }

    fn sha256_file(path: &Path) -> String {
        use sha2::{Digest, Sha256};
        use std::io::Read;
        let mut file = match std::fs::File::open(path) {
            Ok(f) => f,
            Err(_) => return String::new(),
        };
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        loop {
            match file.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => hasher.update(&buf[..n]),
                Err(_) => return String::new(),
            }
        }
        format!("{:x}", hasher.finalize())
    }

    fn ps_expand_zip(zip: &Path, dest: &Path) -> bool {
        let ps = std::env::var("SystemRoot")
            .map(|r| format!("{r}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
            .unwrap_or_else(|_| "powershell.exe".to_string());
        let script = format!(
            "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
            zip.to_string_lossy().replace('\'', ""),
            dest.to_string_lossy().replace('\'', "")
        );
        hidden_cmd(&ps)
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    fn rev_number(rev: &str) -> u64 {
        rev.rsplit(|c: char| !c.is_ascii_digit())
            .next()
            .unwrap_or("")
            .parse::<u64>()
            .unwrap_or(0)
    }

    fn version_gt(a: &str, b: &str) -> bool {
        let pa: Vec<u64> = a.split('.').filter_map(|x| x.parse().ok()).collect();
        let pb: Vec<u64> = b.split('.').filter_map(|x| x.parse().ok()).collect();
        pa > pb
    }

    fn fetch_update_manifest(token: &str) -> Result<serde_json::Value, String> {
        let feed = update_feed();
        let body = curl_get(&feed, token, 30)?;
        let v: serde_json::Value = serde_json::from_slice(&body)
            .map_err(|e| format!("feed json: {e}"))?;
        if v.get("app").is_some() {
            support::verify_release_manifest(&v).map_err(|e| format!("manifest rejected: {e}"))?;
            return Ok(v);
        }
        if let Some(tag) = v.get("tag_name").and_then(|t| t.as_str()) {
            let assets = v.get("assets").and_then(|a| a.as_array()).cloned().unwrap_or_default();
            for a in assets {
                let name = a.get("name").and_then(|x| x.as_str()).unwrap_or("");
                if name == "oce-release.json" {
                    let url = a
                        .get("browser_download_url")
                        .and_then(|x| x.as_str())
                        .ok_or_else(|| "manifest asset has no url".to_string())?;
                    let mb = curl_get(url, token, 30)?;
                    let mut m: serde_json::Value = serde_json::from_slice(&mb)
                        .map_err(|e| format!("manifest json: {e}"))?;
                    if m.get("app").is_none() {
                        return Err("manifest missing app".to_string());
                    }
                    support::verify_release_manifest(&m).map_err(|e| format!("manifest rejected: {e}"))?;
                    if let Some(o) = m.as_object_mut() {
                        o.entry("tag".to_string()).or_insert_with(|| serde_json::Value::String(tag.to_string()));
                    }
                    return Ok(m);
                }
            }
            return Err("release has no oce-release.json asset".to_string());
        }
        Err("unknown feed format".to_string())
    }

    fn pick_webui_root_with_pack(dir: &Path, bundled: PathBuf) -> (PathBuf, String) {
        let mut best: Option<(Vec<u64>, PathBuf, String)> = None;
        let packs = dir.join("packs");
        if let Ok(rd) = std::fs::read_dir(&packs) {
            for entry in rd.flatten() {
                let path = entry.path();
                if !path.join("index.html").is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if !version_gt(&name, DATA_VERSION) {
                    continue;
                }
                let rank: Vec<u64> = name.split('.').filter_map(|x| x.parse().ok()).collect();
                if best.as_ref().map(|b| rank > b.0).unwrap_or(true) {
                    best = Some((rank, path, name));
                }
            }
        }
        match best {
            Some((_, p, v)) => (p, v),
            None => (bundled, DATA_VERSION.to_string()),
        }
    }

    fn current_data_version() -> String {
        ACTIVE_DATA_VERSION.with(|s| {
            let v = s.borrow().clone();
            if v.is_empty() { DATA_VERSION.to_string() } else { v }
        })
    }

    fn update_check_payload() -> String {
        let token = update_token();
        match fetch_update_manifest(&token) {
            Ok(m) => {
                let app_latest = m.get("app").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let data_latest = m.get("data").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let cur_app = REVISION.to_string();
                let cur_data = current_data_version();
                let has_app = rev_number(&app_latest) > rev_number(&cur_app);
                let has_data = version_gt(&data_latest, &cur_data);
                let notes = m.get("notes").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let payload = serde_json::json!({
                    "type": "update-result",
                    "ok": true,
                    "current": { "app": cur_app, "data": cur_data },
                    "latest": { "app": app_latest, "data": data_latest },
                    "hasApp": has_app,
                    "hasData": has_data,
                    "notes": notes,
                    "error": ""
                })
                .to_string();
                if let Ok(mut slot) = UPDATE_MANIFEST.lock() {
                    *slot = Some(m);
                }
                payload
            }
            Err(e) => serde_json::json!({
                "type": "update-result", "ok": false, "error": e
            })
            .to_string(),
        }
    }

    fn find_file_named(dir: &Path, name: &str) -> Option<PathBuf> {
        let rd = std::fs::read_dir(dir).ok()?;
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if let Some(hit) = find_file_named(&p, name) {
                    return Some(hit);
                }
            } else if p.file_name().and_then(|n| n.to_str()) == Some(name) {
                return Some(p);
            }
        }
        None
    }

    fn apply_update_worker(target: &str) -> String {
        let token = update_token();
        let manifest = UPDATE_MANIFEST
            .lock()
            .ok()
            .and_then(|s| s.clone())
            .or_else(|| fetch_update_manifest(&token).ok());
        let Some(m) = manifest else {
            return serde_json::json!({"type":"update-apply-result","ok":false,"target":target,"error":"no manifest; check for updates first"}).to_string();
        };
        let dir = UPDATE_USER_DIR.lock().ok().and_then(|s| s.clone()).unwrap_or_else(std::env::temp_dir);
        if target == "data" {
            let url = m.get("dataUrl").and_then(|v| v.as_str()).unwrap_or("");
            let ver = m.get("data").and_then(|v| v.as_str()).unwrap_or("");
            let want = m.get("dataSha256").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            if url.is_empty() || ver.is_empty() || ver.contains('\0') || ver.contains("..") {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"data","error":"manifest missing data fields"}).to_string();
            }
            if !support::is_sha256_hex(&want) {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"data","error":"manifest missing or invalid dataSha256"}).to_string();
            }
            let packs = dir.join("packs");
            let _ = std::fs::create_dir_all(&packs);
            // Expand-Archive only accepts *.zip, so keep the .zip suffix while downloading.
            let part = packs.join(format!("{ver}.zip"));
            let dest = packs.join(ver);
            let _ = std::fs::remove_dir_all(&dest);
            if let Err(e) = curl_download(url, &token, &part, 300) {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"data","error":e}).to_string();
            }
            let got = sha256_file(&part);
            if got != want {
                let _ = std::fs::remove_file(&part);
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"data","error":format!("sha256 mismatch: got {got}")}).to_string();
            }
            if !ps_expand_zip(&part, &dest) {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"data","error":"extract failed"}).to_string();
            }
            let idx = dest.join("index.html");
            let ok = idx.is_file()
                && std::fs::read_to_string(&idx)
                    .map(|t| t.contains("OPENCLAW_CONTROL_UI_BUILD_INFO"))
                    .unwrap_or(false);
            if !ok {
                let _ = std::fs::remove_dir_all(&dest);
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"data","error":"pack index.html invalid"}).to_string();
            }
            let _ = std::fs::write(
                dest.join("pack.json"),
                serde_json::json!({"version": ver}).to_string(),
            );
            let root_s = dest.to_string_lossy().to_string();
            return serde_json::json!({
                "type": "update-apply-result", "ok": true, "target": "data",
                "version": ver, "root": root_s, "reload": true, "error": ""
            })
            .to_string();
        }
        if target == "app" {
            let url = m.get("appUrl").and_then(|v| v.as_str()).unwrap_or("");
            let want = m.get("appSha256").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
            if url.is_empty() {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":"manifest missing appUrl"}).to_string();
            }
            if !support::is_sha256_hex(&want) {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":"manifest missing or invalid appSha256"}).to_string();
            }
            let upd = dir.join("updates");
            let _ = std::fs::remove_dir_all(&upd);
            let _ = std::fs::create_dir_all(&upd);
            let zip = upd.join("app.zip");
            if let Err(e) = curl_download(url, &token, &zip, 600) {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":e}).to_string();
            }
            let got = sha256_file(&zip);
            if got != want {
                let _ = std::fs::remove_file(&zip);
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":format!("sha256 mismatch: got {got}")}).to_string();
            }
            let extract = upd.join("extract");
            if !ps_expand_zip(&zip, &extract) {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":"extract failed"}).to_string();
            }
            let Some(found) = find_file_named(&extract, "openclaw-webview-host.exe") else {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":"exe not found in archive"}).to_string();
            };
            let staged = upd.join("openclaw-webview-host-new.exe");
            if std::fs::copy(&found, &staged).is_err() {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":"stage exe failed"}).to_string();
            }
            let target_exe = std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
            if target_exe.is_empty() {
                return serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":"current exe path unknown"}).to_string();
            }
            if std::env::var("OC_EVOLUTION_UPDATE_DRY").map(|v| v.trim() == "1").unwrap_or(false) {
                return serde_json::json!({
                    "type": "update-apply-result", "ok": true, "target": "app",
                    "dry": true, "staged": staged.to_string_lossy(), "error": ""
                })
                .to_string();
            }
            let spawned = hidden_cmd(&staged.to_string_lossy())
                .args(["--apply-update", &target_exe])
                .spawn();
            match spawned {
                Ok(_) => {
                    // Let the UI show "restarting" before the host exits.
                    std::thread::sleep(std::time::Duration::from_millis(1200));
                    FORCE_QUIT.store(true, std::sync::atomic::Ordering::SeqCst);
                    if let Some(hwnd) = ACTIVE_HWND_FOR_UPDATE.lock().ok().and_then(|s| *s) {
                        let _ = unsafe { PostMessageW(Some(HWND(hwnd as *mut core::ffi::c_void)), WM_CLOSE, WPARAM(0), LPARAM(0)) };
                    }
                    serde_json::json!({
                        "type": "update-apply-result", "ok": true, "target": "app",
                        "restarting": true, "error": ""
                    })
                    .to_string()
                }
                Err(e) => serde_json::json!({"type":"update-apply-result","ok":false,"target":"app","error":format!("spawn updater failed: {e}")}).to_string(),
            }
        } else {
            serde_json::json!({"type":"update-apply-result","ok":false,"target":target,"error":"unknown target"}).to_string()
        }
    }

    fn now_unix_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    struct WinWindow(HWND);

    impl HasWindowHandle for WinWindow {
        fn window_handle(&self) -> std::result::Result<WindowHandle<'_>, HandleError> {
            let hwnd = NonZeroIsize::new(self.0.0 as isize).ok_or(HandleError::NotSupported)?;
            let mut raw = Win32WindowHandle::new(hwnd);
            let hinstance = unsafe { GetWindowLongPtrW(self.0, GWLP_HINSTANCE) };
            raw.hinstance = NonZeroIsize::new(hinstance);
            let raw = RawWindowHandle::Win32(raw);
            Ok(unsafe { WindowHandle::borrow_raw(raw) })
        }
    }

    fn sync_webview_bounds(hwnd: HWND) {
        let mut client = RECT::default();
        if unsafe { GetClientRect(hwnd, &mut client) }.is_err() {
            return;
        }
        let w = (client.right - client.left).max(0);
        let h = (client.bottom - client.top).max(0);
        ACTIVE_CONTROLLER.with(|slot| {
            if let Some(controller) = slot.borrow().as_ref() {
                if let Ok(c3) = controller.cast::<ICoreWebView2Controller3>() {
                    let dpi = unsafe { GetDpiForWindow(hwnd) };
                    let scale = if dpi > 0 { dpi as f64 / 96.0 } else { 1.0 };
                    let _ = unsafe { c3.SetRasterizationScale(scale) };
                }
                let _ = unsafe {
                    controller.SetBounds(RECT {
                        left: 0,
                        top: 0,
                        right: w,
                        bottom: h,
                    })
                };
            }
        });
    }

    fn ncl_button(hwnd: HWND, code: u32) {
        unsafe {
            let _ = ReleaseCapture();
            let _ = SendMessageW(
                hwnd,
                WM_NCLBUTTONDOWN,
                Some(WPARAM(code as usize)),
                Some(LPARAM(0)),
            );
        }
    }

    fn apply_window_rounding(hwnd: HWND) {
        let pref = if unsafe { IsZoomed(hwnd) }.as_bool() {
            DWMWCP_DONOTROUND
        } else {
            DWMWCP_ROUND
        };
        let border: u32 = DWMWA_COLOR_NONE;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &pref as *const _ as *const std::ffi::c_void,
                size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &border as *const _ as *const std::ffi::c_void,
                size_of::<u32>() as u32,
            );
        }
    }

    static ICON_SEQ: AtomicU32 = AtomicU32::new(0);

    fn load_and_set_icon_from_path(hwnd: HWND, path: &Path) -> bool {
        let path_wide = wide(&path.to_string_lossy());
        let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
        let small_w = unsafe { GetSystemMetricsForDpi(SM_CXSMICON, dpi) }.max(16);
        let small_h = unsafe { GetSystemMetricsForDpi(SM_CYSMICON, dpi) }.max(16);
        let mut ok = false;
        let mut small_icon_raw: isize = 0;
        let mut old_handles: Vec<isize> = Vec::new();
        let mut fresh_handles: Vec<isize> = Vec::new();
        let small = unsafe {
            LoadImageW(
                None,
                PCWSTR(path_wide.as_ptr()),
                IMAGE_ICON,
                small_w,
                small_h,
                LR_LOADFROMFILE,
            )
        };
        if let Ok(handle) = small {
            let icon = HICON(handle.0);
            fresh_handles.push(icon.0 as isize);
            small_icon_raw = icon.0 as isize;
            let prev = unsafe {
                SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(WPARAM(ICON_SMALL as usize)),
                    Some(LPARAM(icon.0 as isize)),
                )
            };
            if prev.0 != 0 && prev.0 != icon.0 as isize {
                old_handles.push(prev.0);
            }
            // WM_SETICON drives taskbar/Alt-Tab; third-party docks often read
            // the window-class icon instead, so keep both in sync.
            let class_prev = unsafe { SetClassLongPtrW(hwnd, GCLP_HICONSM, icon.0 as isize) };
            if class_prev != 0 && class_prev != icon.0 as usize {
                old_handles.push(class_prev as isize);
            }
            ok = true;
        }
        // Big icon: always pick the 256px frame so taskbar/Alt-Tab scale down
        // from a crisp source instead of upscaling a 32px frame.
        let big = unsafe {
            LoadImageW(
                None,
                PCWSTR(path_wide.as_ptr()),
                IMAGE_ICON,
                256,
                256,
                LR_LOADFROMFILE,
            )
        };
        if let Ok(handle) = big {
            let icon = HICON(handle.0);
            fresh_handles.push(icon.0 as isize);
            let prev = unsafe {
                SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(WPARAM(ICON_BIG as usize)),
                    Some(LPARAM(icon.0 as isize)),
                )
            };
            if prev.0 != 0 && prev.0 != icon.0 as isize {
                old_handles.push(prev.0);
            }
            let class_prev = unsafe { SetClassLongPtrW(hwnd, GCLP_HICON, icon.0 as isize) };
            if class_prev != 0 && class_prev != icon.0 as usize {
                old_handles.push(class_prev as isize);
            }
            ok = true;
        }
        if ok && small_icon_raw != 0 {
            tray::sync_icon(hwnd, small_icon_raw);
        }
        // Keep the previous handles alive until the tray has switched to the
        // new one; destroying them first can leave the notification area
        // showing a dead HICON until the next full repaint.
        old_handles.sort_unstable();
        old_handles.dedup();
        for raw in old_handles {
            if raw != 0 && !fresh_handles.contains(&raw) {
                let _ = unsafe { DestroyIcon(HICON(raw as *mut _)) };
            }
        }
        ok
    }

    fn install_window_icon(hwnd: HWND, cli: &Cli, webui_root: &Path) {
        let mut candidates: Vec<std::path::PathBuf> = Vec::new();
        if let Some(path) = &cli.icon {
            candidates.push(path.clone());
        }
        if let Some(path) = support::icon_override() {
            candidates.push(path);
        }
        // After the first successful avatar capture the cached agent ICO is
        // the startup icon; the bundled OpenClaw logo is only the first-launch
        // fallback (and the icon when following is explicitly disabled).
        if let Some(cached) = notify::startup_icon_path() {
            candidates.push(cached);
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join(support::icon_file_name()));
            }
        }
        candidates.push(webui_root.join(support::icon_file_name()));
        for path in candidates {
            if !path.is_file() {
                continue;
            }
            if load_and_set_icon_from_path(hwnd, &path) {
                break;
            }
        }
    }

    fn window_state_payload(hwnd: HWND) -> String {
        let maximized = unsafe { IsZoomed(hwnd) }.as_bool();
        // Authoritative OS focus flag for the overlay (document.hasFocus() in
        // WebView2 is not reliable when the window is merely covered).
        let focused = unsafe { GetForegroundWindow() == hwnd };
        serde_json::json!({ "type": "window-state", "maximized": maximized, "focused": focused }).to_string()
    }

    fn post_window_state(hwnd: HWND, webview: &ICoreWebView2) {
        let payload = HSTRING::from(window_state_payload(hwnd));
        let _ = unsafe { webview.PostWebMessageAsJson(PCWSTR(payload.as_ptr())) };
    }

    fn set_window_icon_from_bytes(hwnd: HWND, bytes: &[u8]) -> Result<()> {
        let seq = ICON_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "openclaw-evolution-icon-{}-{}.ico",
            std::process::id(),
            seq
        ));
        std::fs::write(&path, bytes)
            .with_context(|| format!("write icon temp {}", path.display()))?;
        let ok = load_and_set_icon_from_path(hwnd, &path);
        let _ = std::fs::remove_file(&path);
        if !ok {
            return Err(anyhow!("LoadImageW failed for dynamic window icon"));
        }
        Ok(())
    }

    /// Explorer caches the taskbar button identity for an AppUserModelID
    /// shortcut and does not reliably re-read it after WM_SETICON alone.
    /// Delete/AddTab recreates just the button so it picks up the new icon
    /// without hiding or restarting the window. Tool (offscreen) windows have
    /// no taskbar button, so skip them.
    fn refresh_taskbar_button(hwnd: HWND) {
        let ex_style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
        if ex_style & WS_EX_TOOLWINDOW.0 != 0 {
            return;
        }
        let result: windows::core::Result<()> = (|| {
            let taskbar: ITaskbarList =
                unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER)? };
            unsafe {
                taskbar.HrInit()?;
                taskbar.DeleteTab(hwnd)?;
                taskbar.AddTab(hwnd)?;
            }
            Ok(())
        })();
        if let Err(err) = result {
            eprintln!("webview-host: taskbar icon refresh failed: {err}");
        }
    }

    fn dock_refresh_enabled() -> bool {
        !matches!(
            std::env::var("OC_EVOLUTION_DOCK_REFRESH")
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase()
                .as_str(),
            "0" | "off" | "false" | "no" | "never"
        )
    }

    fn my_dock_finder_running() -> bool {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        };
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return false;
            };
            let mut pe = PROCESSENTRY32W {
                dwSize: size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            let mut found = false;
            if Process32FirstW(snap, &mut pe).is_ok() {
                loop {
                    let end = pe
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(pe.szExeFile.len());
                    let name =
                        String::from_utf16_lossy(&pe.szExeFile[..end]).to_ascii_lowercase();
                    if name == "dock_64.exe" || name == "mydock.exe" {
                        found = true;
                        break;
                    }
                    if Process32NextW(snap, &mut pe).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
            found
        }
    }

    /// MyDockFinder caches a window/process icon and only re-reads it for a
    /// brand-new process/window. Allow one relaunch per icon hash per 30s so a
    /// mistaken/looping icon update can never bounce the app endlessly.
    fn dock_relaunch_guard_allows() -> bool {
        let Ok(bytes) = std::fs::read(notify::icon_cache_path()) else {
            return true;
        };
        let hash = notify::icon_primary_hash(&bytes);
        let path = notify::icon_cache_path().with_file_name("dock-relaunch.txt");
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        if let Ok(text) = std::fs::read_to_string(&path) {
            let mut parts = text.split_whitespace();
            if let (Some(h), Some(t)) = (parts.next(), parts.next()) {
                if h == format!("{hash:016x}") {
                    if let Ok(ts) = t.parse::<u64>() {
                        if now.saturating_sub(ts) < 30 {
                            return false;
                        }
                    }
                }
            }
        }
        let _ = std::fs::write(&path, format!("{hash:016x} {now}"));
        true
    }

    fn request_dock_relaunch(hwnd: HWND) {
        if !dock_refresh_enabled() || !my_dock_finder_running() || !dock_relaunch_guard_allows() {
            return;
        }
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        let helper = std::process::Command::new(&exe)
            .arg("--relaunch-after")
            .arg(std::process::id().to_string())
            .spawn();
        if helper.is_ok() {
            request_quit(hwnd);
        }
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            // Frameless host: client covers the whole window, including the
            // area Windows normally uses for the caption. The WebUI header
            // becomes the title bar (drag/shade via WebView2 bridge).
            WM_NCCALCSIZE => LRESULT(0),
            WM_GETMINMAXINFO => {
                if lparam.0 != 0 {
                    let mmi = &mut *(lparam.0 as *mut MINMAXINFO);
                    mmi.ptMinTrackSize.x = 760;
                    mmi.ptMinTrackSize.y = 520;
                    let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                    let mut info = MONITORINFO {
                        cbSize: size_of::<MONITORINFO>() as u32,
                        ..Default::default()
                    };
                    if GetMonitorInfoW(monitor, &mut info).as_bool() {
                        mmi.ptMaxPosition.x = info.rcWork.left - info.rcMonitor.left;
                        mmi.ptMaxPosition.y = info.rcWork.top - info.rcMonitor.top;
                        mmi.ptMaxSize.x = info.rcWork.right - info.rcWork.left;
                        mmi.ptMaxSize.y = info.rcWork.bottom - info.rcWork.top;
                        // Let the user resize freely beyond the work area.
                        mmi.ptMaxTrackSize.x = info.rcMonitor.right - info.rcMonitor.left;
                        mmi.ptMaxTrackSize.y = info.rcMonitor.bottom - info.rcMonitor.top;
                    }
                }
                LRESULT(0)
            }
            WM_SHOWWINDOW => {
                set_webview_active(wparam.0 != 0);
                unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
            }
            WM_EXITSIZEMOVE => {
                save_window_geometry(hwnd);
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            WM_SIZE => {
                sync_webview_bounds(hwnd);
                apply_window_rounding(hwnd);
                if !unsafe { IsZoomed(hwnd) }.as_bool() && !unsafe { IsIconic(hwnd) }.as_bool() {
                    let mut wr = RECT::default();
                    if unsafe { GetWindowRect(hwnd, &mut wr) }.is_ok() {
                        LAST_NORMAL_RECT.with(|c| c.set(Some(wr)));
                    }
                }
                let reason = wparam.0 as u32;
                if reason == SIZE_MAXIMIZED || reason == SIZE_RESTORED {
                    let maximized = unsafe { IsZoomed(hwnd) }.as_bool();
                    let changed = LAST_MAXIMIZED.with(|last| {
                        if last.get() == Some(maximized) {
                            false
                        } else {
                            last.set(Some(maximized));
                            true
                        }
                    });
                    if changed {
                        // Never call WebView2 IPC from inside WM_SIZE: WM_SIZE runs
                        // inside the native resize loop, and re-entering the web
                        // message handler aborted interactive edge resizing.
                        let _ = unsafe {
                            PostMessageW(
                                Some(hwnd),
                                WM_APP_WINDOW_STATE,
                                WPARAM(maximized as usize),
                                LPARAM(0),
                            )
                        };
                    }
                }
                LRESULT(0)
            }
            notify::WM_APP_NOTIFY_ACTIVATE => {
                if unsafe { IsIconic(hwnd) }.as_bool() {
                    let _ = unsafe { ShowWindow(hwnd, SW_RESTORE) };
                }
                let _ = unsafe { ShowWindow(hwnd, SW_SHOW) };
                let _ = unsafe { SetForegroundWindow(hwnd) };
                LRESULT(0)
            }
            WM_APP_WINDOW_STATE => {
                ACTIVE_WEBVIEW.with(|slot| {
                    if let Some(webview) = slot.borrow().clone() {
                        post_window_state(hwnd, &webview);
                    }
                });
                LRESULT(0)
            }
            WM_ACTIVATE => {
                // Activation change: push refreshed window-state (focused flag).
                let _ = unsafe {
                    PostMessageW(Some(hwnd), WM_APP_WINDOW_STATE, WPARAM(0), LPARAM(0))
                };
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            audio::WM_APP_AUDIO_LEVEL => {
                let frame = AUDIO_MONITOR.with(|slot| {
                    slot.borrow().as_ref().map(|monitor| monitor.frame())
                });
                if let Some(frame) = frame {
                    let fresh = AUDIO_LAST_SEQ.with(|last| {
                        if last.get() == frame.seq {
                            false
                        } else {
                            last.set(frame.seq);
                            true
                        }
                    });
                    if fresh && frame.seq > 0 {
                        ACTIVE_WEBVIEW.with(|slot| {
                            if let Some(webview) = slot.borrow().as_ref() {
                                let payload = serde_json::json!({
                                    "type": "audio-level",
                                    "level": frame.level,
                                    "low": frame.low,
                                    "db": frame.db,
                                })
                                .to_string();
                                let text = HSTRING::from(payload);
                                let _ = unsafe {
                                    webview.PostWebMessageAsJson(PCWSTR(text.as_ptr()))
                                };
                            }
                        });
                    }
                }
                LRESULT(0)
            }
            WM_TIMER => {
                if wparam.0 == AUDIO_GATE_TIMER_ID {
                    audio_refresh_gate(hwnd);
                    return LRESULT(0);
                }
                if wparam.0 == ICON_REFRESH_TIMER_ID {
                    let _ = unsafe { KillTimer(Some(hwnd), ICON_REFRESH_TIMER_ID) };
                    refresh_taskbar_button(hwnd);
                    let small = unsafe {
                        SendMessageW(
                            hwnd,
                            WM_GETICON,
                            Some(WPARAM(0)),
                            Some(LPARAM(0)),
                        )
                    }
                    .0 as isize;
                    if small != 0 {
                        tray::sync_icon(hwnd, small);
                    }
                    return LRESULT(0);
                }
                if wparam.0 == ICON_RELAUNCH_TIMER_ID {
                    let _ = unsafe { KillTimer(Some(hwnd), ICON_RELAUNCH_TIMER_ID) };
                    request_dock_relaunch(hwnd);
                    return LRESULT(0);
                }
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            WM_APP_QUOTA_RESULT => {
                let payload = QUOTA_RESULT
                    .lock()
                    .ok()
                    .and_then(|mut slot| slot.take());
                if let Some(payload) = payload {
                    ACTIVE_WEBVIEW.with(|slot| {
                        if let Some(webview) = slot.borrow().clone() {
                            let text = HSTRING::from(payload);
                            let _ = unsafe {
                                webview.PostWebMessageAsJson(PCWSTR(text.as_ptr()))
                            };
                        }
                    });
                }
                LRESULT(0)
            }
            WM_APP_UPDATE_RESULT => {
                let payload = UPDATE_RESULT.lock().ok().and_then(|mut s| s.take());
                if let Some(payload) = payload {
                    let parsed = serde_json::from_str::<serde_json::Value>(&payload).ok();
                    let reload = parsed
                        .as_ref()
                        .and_then(|v| v.get("reload").and_then(|x| x.as_bool()))
                        .unwrap_or(false);
                    if reload {
                        if let Some(v) = parsed.as_ref() {
                            if let (Some(root), Some(ver)) = (
                                v.get("root").and_then(|x| x.as_str()),
                                v.get("version").and_then(|x| x.as_str()),
                            ) {
                                ACTIVE_WEBUI_ROOT
                                    .with(|slot| *slot.borrow_mut() = Some(PathBuf::from(root)));
                                ACTIVE_DATA_VERSION.with(|slot| *slot.borrow_mut() = ver.to_string());
                            }
                        }
                    }
                    ACTIVE_WEBVIEW.with(|slot| {
                        if let Some(webview) = slot.borrow().clone() {
                            let text = HSTRING::from(payload.clone());
                            let _ = unsafe { webview.PostWebMessageAsJson(PCWSTR(text.as_ptr())) };
                            if reload {
                                let _ = unsafe { webview.Reload() };
                            }
                        }
                    });
                }
                LRESULT(0)
            }
            WM_DPICHANGED => {
                // Windows supplies the suggested frame rect for the new
                // monitor DPI; follow it and re-fit the WebView to the client.
                if lparam.0 != 0 {
                    let suggested = *(lparam.0 as *const RECT);
                    let _ = SetWindowPos(
                        hwnd,
                        None,
                        suggested.left,
                        suggested.top,
                        suggested.right - suggested.left,
                        suggested.bottom - suggested.top,
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
                sync_webview_bounds(hwnd);
                LRESULT(0)
            }
            WM_CLOSE => {
                save_window_geometry(hwnd);
                use std::sync::atomic::Ordering as AtOrdering;
                if !FORCE_QUIT.load(AtOrdering::SeqCst)
                    && CLOSE_TO_TRAY.load(AtOrdering::SeqCst)
                    && tray::active()
                {
                    // Close-to-tray: keep the WebView and gateway socket alive.
                    let _ = unsafe { ShowWindow(hwnd, SW_HIDE) };
                    LRESULT(0)
                } else {
                    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
                }
            }
            m if m == tray::WM_APP_TRAY => {
                tray::handle_message(hwnd, lparam);
                LRESULT(0)
            }
            WM_DESTROY => {
                save_window_geometry(hwnd);
                tray::remove(hwnd);
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    fn splash_theme_path(dir: &Path) -> PathBuf {
        dir.join("theme.json")
    }

    /// Last app theme the overlay reported ("light"/"dark"); "" when unknown.
    /// Used to paint the native window and the first splash frame in the right
    /// colour before any page script can read localStorage.
    fn read_splash_theme(dir: &Path) -> String {
        let path = splash_theme_path(dir);
        let text = match std::fs::read_to_string(&path) {
            Ok(text) => text,
            Err(_) => return String::new(),
        };
        let value: serde_json::Value = match serde_json::from_str(&text) {
            Ok(value) => value,
            Err(_) => return String::new(),
        };
        match value.get("theme").and_then(|v| v.as_str()) {
            Some("light") => "light".to_string(),
            Some("dark") => "dark".to_string(),
            _ => String::new(),
        }
    }

    fn auth_ok_marker(dir: &Path) -> PathBuf {
        dir.join("device-auth.ok")
    }

    /// Remove the one-time bootstrap token from the hash once the profile has a
    /// working device credential. Otherwise every launch reuses an already
    /// consumed/expired token and the Control UI flashes its gateway login screen.
    fn strip_bootstrap_token(parsed: &mut url::Url) {
        if !parsed.fragment().map(|f| f.contains("bootstrapToken")).unwrap_or(false) {
            return;
        }
        let pairs: Vec<(String, String)> = url::form_urlencoded::parse(parsed.fragment().unwrap_or("").as_bytes())
            .into_owned()
            .filter(|(k, _)| k != "bootstrapToken" && k != "bootstrapProfile")
            .collect();
        let fragment = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(pairs)
            .finish();
        parsed.set_fragment(if fragment.is_empty() { None } else { Some(&fragment) });
    }

    fn last_agent_path(dir: &Path) -> PathBuf {
        dir.join("last-agent.txt")
    }

    fn read_last_agent_id(dir: &Path) -> String {
        match std::fs::read_to_string(last_agent_path(dir)) {
            Ok(text) => {
                let id = text.trim().to_string();
                if id.len() <= 96 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ':') {
                    id
                } else {
                    String::new()
                }
            }
            Err(_) => String::new(),
        }
    }

    fn write_last_agent_id(dir: &Path, id: &str) {
        let path = last_agent_path(dir);
        let stale = std::fs::read_to_string(&path).map(|t| t.trim() != id).unwrap_or(true);
        if stale {
            let _ = std::fs::write(&path, id);
        }
    }

    fn env_flag(name: &str, default_on: bool) -> bool {
        match std::env::var(name) {
            Ok(v) => {
                let v = v.trim().to_ascii_lowercase();
                !(v == "0" || v == "off" || v == "false" || v == "no")
            }
            Err(_) => default_on,
        }
    }

    fn read_usage_import(dir: &Path) -> String {
        let mut paths: Vec<PathBuf> = Vec::new();
        if let Ok(p) = std::env::var("OC_EVOLUTION_QUOTA_IMPORT") {
            if !p.trim().is_empty() {
                paths.push(PathBuf::from(p.trim()));
            }
        }
        paths.push(dir.join("quota-import.json"));
        for path in paths {
            if !path.is_file() {
                continue;
            }
            if let Ok(text) = std::fs::read_to_string(&path) {
                let trimmed = text.trim();
                if !trimmed.is_empty() && trimmed.len() <= 256 * 1024 {
                    return trimmed.to_string();
                }
            }
        }
        String::new()
    }

    fn start_route() -> String {
        match std::env::var("OC_EVOLUTION_START_ROUTE") {
            Ok(v) if !v.trim().is_empty() => {
                let v = v.trim().to_string();
                if v.starts_with('/') && !v.starts_with("//") { v } else { "/new".to_string() }
            }
            _ => "/new".to_string(),
        }
    }

    fn load_class_icons(cli: &Cli) -> (Option<HICON>, Option<HICON>) {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(path) = &cli.icon {
            candidates.push(path.clone());
        }
        if let Some(path) = support::icon_override() {
            candidates.push(path);
        }
        if let Some(cached) = notify::startup_icon_path() {
            candidates.push(cached);
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join(support::icon_file_name()));
            }
        }
        for path in candidates {
            if !path.is_file() {
                continue;
            }
            let wide_path = wide(&path.to_string_lossy());
            let small_w = unsafe { GetSystemMetrics(SM_CXSMICON) }.max(16);
            let small_h = unsafe { GetSystemMetrics(SM_CYSMICON) }.max(16);
            let big = unsafe {
                LoadImageW(
                    None,
                    PCWSTR(wide_path.as_ptr()),
                    IMAGE_ICON,
                    256,
                    256,
                    LR_LOADFROMFILE,
                )
            }
            .ok()
            .map(|h| HICON(h.0));
            let small = unsafe {
                LoadImageW(
                    None,
                    PCWSTR(wide_path.as_ptr()),
                    IMAGE_ICON,
                    small_w,
                    small_h,
                    LR_LOADFROMFILE,
                )
            }
            .ok()
            .map(|h| HICON(h.0));
            if big.is_some() || small.is_some() {
                return (big, small);
            }
        }
        (None, None)
    }

    fn create_window(cli: &Cli, hinstance: HINSTANCE, background: u32) -> anyhow::Result<HWND> {
        OFFSCREEN_MODE.store(cli.offscreen, Ordering::Relaxed);
        let class_wide = wide(WINDOW_CLASS);
        let title_wide = wide(if cli.title.trim().is_empty() {
            WINDOW_TITLE
        } else {
            &cli.title
        });
        let brush = unsafe { CreateSolidBrush(COLORREF(background)) };
        let (class_icon, class_icon_small) = load_class_icons(cli);
        let mut wc: WNDCLASSEXW = unsafe { std::mem::zeroed() };
        wc.cbSize = size_of::<WNDCLASSEXW>() as u32;
        wc.style = CS_HREDRAW | CS_VREDRAW;
        wc.lpfnWndProc = Some(wnd_proc);
        wc.hInstance = hinstance;
        wc.hbrBackground = brush;
        wc.hIcon = class_icon.unwrap_or_default();
        wc.hIconSm = class_icon_small.unwrap_or_default();
        wc.lpszClassName = PCWSTR(class_wide.as_ptr());
        let atom = unsafe { RegisterClassExW(&wc) };
        if atom == 0 {
            let err = windows::core::Error::from_thread();
            if err.code().0 != 0x0000_0580 { // ERROR_CLASS_ALREADY_EXISTS
                return Err(anyhow!("RegisterClassExW failed: {err}"));
            }
        }

        let (x, y) = if cli.offscreen {
            (-3200, -3200)
        } else {
            (CW_USEDEFAULT, CW_USEDEFAULT)
        };
        let ex_style = if cli.offscreen {
            WS_EX_TOOLWINDOW
        } else {
            WS_EX_APPWINDOW
        };
        // Frameless host: no system caption/titlebar at all. WS_THICKFRAME
        // still gives Aero Snap/shadow; WM_NCCALCSIZE removes the visible
        // frame, so client pixels reach every window edge. Drag/resize come
        // from the WebUI header and edge hit zones via the JS bridge.
        let style = WS_POPUP | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU;
        // Per-monitor V2 DPI awareness is enabled before creating this window.
        // Offscreen keeps raw physical bounds (dpi=96 semantics) so capture
        // evidence stays 1:1. The visible window is refined after creation
        // once `GetDpiForWindow` tells us the actual monitor DPI.
        let outer_w = cli.width.max(320);
        let outer_h = cli.height.max(240);
        let hwnd = unsafe {
            CreateWindowExW(
                ex_style,
                PCWSTR(class_wide.as_ptr()),
                PCWSTR(title_wide.as_ptr()),
                style,
                x,
                y,
                outer_w.max(320),
                outer_h.max(240),
                None,
                None,
                Some(hinstance),
                None,
            )
        }
        .context("CreateWindowExW failed")?;

        if cli.offscreen {
            unsafe {
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                let _ = UpdateWindow(hwnd);
            }
        } else {
            // Now that the HWND exists, query the real DPI of the monitor it
            // landed on. Treat `--size` as logical CSS viewport pixels; the
            // frameless window has no caption frame, so its window rect IS
            // the client rect (CSS viewport = physical / scale).
            let real_dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
            let scale = real_dpi as f64 / 96.0;
            let mut fit_w = ((cli.width as f64 * scale).round() as i32).max(320);
            let mut fit_h = ((cli.height as f64 * scale).round() as i32).max(240);
            // 125%/150% 缩放时 1280x820 逻辑像素会换算成比 1080p 屏幕还高的物理尺寸
            // （1920x1230），窗口超出屏幕导致整页被裁、像「错位」。这里按显示器工作区
            // 夹紧并居中，保证任何缩放比例下窗口都完整落在屏内。
            let mut place = RECT::default();
            let mut work = false;
            let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
                let wa_w = info.rcWork.right - info.rcWork.left;
                let wa_h = info.rcWork.bottom - info.rcWork.top;
                if wa_w > 0 && wa_h > 0 {
                    let margin = 8;
                    let max_w = (wa_w - 2 * margin).max(320);
                    let max_h = (wa_h - 2 * margin).max(240);
                    fit_w = fit_w.min(max_w);
                    fit_h = fit_h.min(max_h);
                    let px = info.rcWork.left + ((wa_w - fit_w) / 2).max(margin);
                    let py = info.rcWork.top + ((wa_h - fit_h) / 2).max(margin);
                    place = RECT { left: px, top: py, right: px + fit_w, bottom: py + fit_h };
                    work = true;
                }
            }
            // Restore the last close's geometry when it still lands on a monitor.
            let mut start_maximized = false;
            if let Some((gl, gt, gw, gh, gmax)) = load_window_geometry() {
                let mut want = RECT { left: gl, top: gt, right: gl + gw, bottom: gt + gh };
                let mon = unsafe { MonitorFromRect(&want as *const RECT, MONITOR_DEFAULTTONULL) };
                if !mon.0.is_null() {
                    let mut minfo = MONITORINFO {
                        cbSize: size_of::<MONITORINFO>() as u32,
                        ..Default::default()
                    };
                    if unsafe { GetMonitorInfoW(mon, &mut minfo) }.as_bool() {
                        let wa = minfo.rcWork;
                        let wa_w = wa.right - wa.left;
                        let wa_h = wa.bottom - wa.top;
                        let margin = 8;
                        let w = gw.min((wa_w - 2 * margin).max(320)).max(320);
                        let h = gh.min((wa_h - 2 * margin).max(240)).max(240);
                        let min_vis = 120;
                        let lo_x = wa.left - w + min_vis;
                        let hi_x = wa.right - min_vis;
                        let left = gl.clamp(lo_x.min(hi_x), hi_x.max(lo_x));
                        let top = gt.clamp(wa.top, wa.bottom.saturating_sub(80).max(wa.top));
                        want = RECT { left, top, right: left + w, bottom: top + h };
                        place = want;
                        work = true;
                        start_maximized = gmax;
                    }
                }
            }
            let _ = if work {
                unsafe {
                    SetWindowPos(
                        hwnd,
                        None,
                        place.left,
                        place.top,
                        place.right - place.left,
                        place.bottom - place.top,
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    )
                }
            } else {
                unsafe {
                    SetWindowPos(
                        hwnd,
                        None,
                        0,
                        0,
                        fit_w,
                        fit_h,
                        SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
                    )
                }
            };
            LAST_NORMAL_RECT.with(|c| c.set(Some(place)));
            unsafe {
                apply_window_rounding(hwnd);
                let _ = ShowWindow(hwnd, if start_maximized { SW_SHOWMAXIMIZED } else { SW_SHOW });
                let _ = UpdateWindow(hwnd);
            }
        }
        Ok(hwnd)
    }

    #[derive(Default, Debug)]
    struct ServedStats {
        index_served: bool,
        setup_served: bool,
        files_served: u64,
        bytes_served: u64,
        paths_sample: Vec<String>,
        blocked_upgrades: u64,
    }

    #[derive(Default)]
    struct BridgeState {
        webview: Option<ICoreWebView2>,
        pings: Vec<String>,
        pongs: u32,
        pong_ack: bool,
        selftest: Option<serde_json::Value>,
        other_messages: u64,
        last_bridge_error: Option<String>,
        icon_updates: u64,
        last_icon_label: Option<String>,
        last_icon_bytes: usize,
        last_icon_error: Option<String>,
        notify_events: Vec<serde_json::Value>,
        notify_errors: Vec<String>,
        notify_ready: bool,
        setup_saved: Option<String>,
    }

    fn request_upgrade_header(request: &ICoreWebView2WebResourceRequest) -> bool {
        let Ok(headers) = (unsafe { request.Headers() }) else {
            return false;
        };
        let name = wide("Upgrade");
        let mut has = BOOL(0);
        unsafe {
            if headers.Contains(PCWSTR(name.as_ptr()), &mut has).is_ok() && has.as_bool() {
                return true;
            }
        }
        let key = wide("Sec-WebSocket-Key");
        let mut has_key = BOOL(0);
        unsafe {
            headers
                .Contains(PCWSTR(key.as_ptr()), &mut has_key)
                .is_ok()
                && has_key.as_bool()
        }
    }

    fn install_local_baseline(
        view: &WebView,
        webui_root: &Path,
        origin: &str,
        stats: Arc<Mutex<ServedStats>>,
    ) -> anyhow::Result<()> {
        let webview = view.webview();
        let env = view.environment();
        let _ = webui_root;
        let origin_owned = origin.to_string();
        let stats_clone = stats.clone();

        let handler = WebResourceRequestedEventHandler::create(Box::new(move |_sender, args| unsafe {
            let Some(args) = args else {
                return Ok(());
            };
            let request = args.Request()?;

            let mut method_pw = PWSTR::null();
            request.Method(&mut method_pw)?;
            let method = take_pwstr(method_pw);
            if !method.eq_ignore_ascii_case("GET") {
                return Ok(());
            }
            if request_upgrade_header(&request) {
                if let Ok(mut st) = stats_clone.lock() {
                    st.blocked_upgrades += 1;
                }
                return Ok(());
            }

            let mut uri_pw = PWSTR::null();
            request.Uri(&mut uri_pw)?;
            let uri = take_pwstr(uri_pw);

            // Only serve local baseline files for the Gateway UI origin.
            if !uri.starts_with(&origin_owned) {
                return Ok(());
            }
            // /ws is a WebSocket endpoint, never a UI asset; leave it alone.
            if uri.starts_with(&format!("{origin_owned}/ws"))
                || uri.starts_with(&format!("{origin_owned}/api/"))
            {
                return Ok(());
            }

            // Gateway connection setup page (first run / unreachable gateway).
            if uri.starts_with(&format!("{origin_owned}/__oce__/setup")) {
                let bytes = SETUP_HTML.as_bytes().to_vec();
                if let Some(stream) = SHCreateMemStream(Some(bytes.as_slice())) {
                    let headers = format!(
                        "Content-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\n",
                        bytes.len()
                    );
                    let reason_wide = wide("OK");
                    let headers_wide = wide(&headers);
                    if let Ok(response) = env.CreateWebResourceResponse(
                        &stream,
                        200,
                        PCWSTR(reason_wide.as_ptr()),
                        PCWSTR(headers_wide.as_ptr()),
                    ) {
                        args.SetResponse(&response)?;
                    }
                }
                if let Ok(mut st) = stats_clone.lock() {
                    st.setup_served = true;
                    st.files_served += 1;
                    st.bytes_served += bytes.len() as u64;
                }
                return Ok(());
            }

            let root = ACTIVE_WEBUI_ROOT
                .with(|s| s.borrow().clone())
                .unwrap_or_default();
            let Some((path, mime)) = resolve_webui_file(&root, &uri) else {
                return Ok(()); // dynamic config / gateway API / SPA routes fall through
            };

            // Hot-asset cache: repeated F5/SPA loads reuse small files without
            // touching disk on every WebResourceRequested callback.
            static WEBUI_HOT_CACHE: std::sync::OnceLock<
                std::sync::Mutex<std::collections::HashMap<PathBuf, Arc<Vec<u8>>>>,
            > = std::sync::OnceLock::new();
            let cache = WEBUI_HOT_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
            let bytes: Arc<Vec<u8>> = match cache.lock().ok().and_then(|c| c.get(&path).cloned()) {
                Some(hit) => hit,
                None => match std::fs::read(&path) {
                    Ok(b) => {
                        let b = Arc::new(b);
                        if b.len() <= 512 * 1024 {
                            if let Ok(mut c) = cache.lock() {
                                if c.len() < 512 {
                                    c.insert(path.clone(), b.clone());
                                }
                            }
                        }
                        b
                    }
                    Err(err) => {
                        eprintln!(
                            "webview-host: local asset read failed {}: {err}",
                            path.display()
                        );
                        return Ok(());
                    }
                },
            };
            let Some(stream) = SHCreateMemStream(Some(bytes.as_slice())) else {
                return Ok(());
            };
            let rel = path
                .strip_prefix(&root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let cache_control = if rel == "index.html" {
                "no-cache"
            } else if rel.starts_with("assets/") || rel.starts_with("fonts/") {
                "public, max-age=31536000, immutable"
            } else {
                "public, max-age=3600"
            };
            let headers = format!(
                "Content-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: {cache_control}\r\n",
                bytes.len()
            );
            let reason_wide = wide("OK");
            let headers_wide = wide(&headers);
            let response = env.CreateWebResourceResponse(
                &stream,
                200,
                PCWSTR(reason_wide.as_ptr()),
                PCWSTR(headers_wide.as_ptr()),
            )?;
            args.SetResponse(&response)?;

            if let Ok(mut st) = stats_clone.lock() {
                st.files_served += 1;
                st.bytes_served += bytes.len() as u64;
                if rel == "index.html" {
                    st.index_served = true;
                }
                if st.paths_sample.len() < 40 {
                    st.paths_sample.push(rel);
                }
            }
            Ok(())
        }));

        let filter = wide(&format!("{origin}/*"));
        unsafe {
            webview.AddWebResourceRequestedFilter(
                PCWSTR(filter.as_ptr()),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
            )?;
            let mut token: i64 = 0;
            webview.add_WebResourceRequested(&handler, &mut token)?;
        }
        Ok(())
    }

    fn apply_offscreen_bounds(view: &WebView, width: i32, height: i32) {
        let controller = view.controller();
        unsafe {
            if let Ok(c2) = controller.cast::<ICoreWebView2Controller2>() {
                let _ = c2.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                    A: 0xFF,
                    R: 0x11,
                    G: 0x11,
                    B: 0x13,
                });
            }
            if let Ok(c3) = controller.cast::<ICoreWebView2Controller3>() {
                let _ = c3.SetShouldDetectMonitorScaleChanges(false);
                // Offscreen renders at 1 CSS px unless a DPI-scaling test asks
                // for another decive scale (e.g. 1.5 = Windows 150%).
                let scale = std::env::var("OC_EVOLUTION_TEST_RASTER_SCALE")
                    .ok()
                    .and_then(|v| v.parse::<f64>().ok())
                    .filter(|v| *v >= 0.5 && *v <= 4.0)
                    .unwrap_or(1.0);
                let _ = c3.SetRasterizationScale(scale);
            }
            let _ = controller.SetBounds(RECT {
                left: 0,
                top: 0,
                right: width,
                bottom: height,
            });
            let _ = controller.SetIsVisible(true);
        }
    }

    fn pump_pending_messages() -> bool {
        let mut msg = MSG::default();
        loop {
            let has = unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE) };
            if !has.as_bool() {
                return false;
            }
            if msg.message == WM_QUIT {
                return true;
            }
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    fn pump_until<F: FnMut() -> bool>(timeout: Duration, mut done: F) -> bool {
        let deadline = Instant::now() + timeout;
        loop {
            if pump_pending_messages() {
                return true;
            }
            if done() {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(12));
        }
    }

    fn capture_preview(webview: &ICoreWebView2, path: &Path) -> anyhow::Result<u64> {
        let stream = unsafe { CreateStreamOnHGlobal(HGLOBAL::default(), true) }
            .context("CreateStreamOnHGlobal failed")?;
        let (tx, rx) = std::sync::mpsc::channel::<std::result::Result<(), String>>();
        let handler = CapturePreviewCompletedHandler::create(Box::new(move |error| {
            let result = error.map_err(|e| e.to_string());
            let _ = tx.send(result);
            Ok(())
        }));
        unsafe {
            webview.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &handler,
            )?;
        }
        let mut outcome: Option<std::result::Result<(), String>> = None;
        let completed = pump_until(Duration::from_secs(12), || match rx.try_recv() {
            Ok(res) => {
                outcome = Some(res);
                true
            }
            Err(_) => false,
        });
        if !completed {
            return Err(anyhow!("CapturePreview timed out"));
        }
        if let Some(Err(err)) = outcome {
            return Err(anyhow!("CapturePreview failed: {err}"));
        }

        let mut stat = STATSTG::default();
        unsafe {
            stream
                .Stat(&mut stat, STATFLAG_NONAME)
                .context("IStream::Stat failed")?;
            stream
                .Seek(0, STREAM_SEEK_SET, None)
                .context("IStream::Seek failed")?;
        }
        let len = stat.cbSize as usize;
        if len == 0 {
            return Err(anyhow!("CapturePreview returned an empty stream"));
        }
        let mut buf = vec![0u8; len];
        let mut read: u32 = 0;
        unsafe {
            stream
                .Read(
                    buf.as_mut_ptr() as *mut std::ffi::c_void,
                    len as u32,
                    Some(&mut read),
                )
                .ok()
                .context("IStream::Read failed")?;
        }
        buf.truncate(read as usize);
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(path, &buf).with_context(|| format!("write {}", path.display()))?;
        Ok(buf.len() as u64)
    }

    fn execute_script(webview: &ICoreWebView2, script: &str) -> anyhow::Result<String> {
        let (tx, rx) = std::sync::mpsc::channel::<std::result::Result<String, String>>();
        let handler = ExecuteScriptCompletedHandler::create(Box::new(move |error, result| {
            let out = error
                .map(|_| result)
                .map_err(|e| format!("0x{:08x}", e.code().0));
            let _ = tx.send(out);
            Ok(())
        }));
        let script_wide = wide(script);
        unsafe {
            webview.ExecuteScript(PCWSTR(script_wide.as_ptr()), &handler)?;
        }
        let mut outcome: Option<std::result::Result<String, String>> = None;
        let completed = pump_until(Duration::from_secs(8), || match rx.try_recv() {
            Ok(res) => {
                outcome = Some(res);
                true
            }
            Err(_) => false,
        });
        match (completed, outcome) {
            (true, Some(Ok(raw))) => {
                // ExecuteScript returns a JSON-encoded string result.
                Ok(serde_json::from_str::<String>(&raw).unwrap_or(raw))
            }
            (true, Some(Err(err))) => Err(anyhow!("ExecuteScript failed: {err}")),
            _ => Err(anyhow!("ExecuteScript timed out")),
        }
    }

    fn index_build_id(index_path: &Path) -> Option<String> {
        let text = std::fs::read_to_string(index_path).ok()?;
        let key = "\"buildId\":\"";
        let start = text.find(key)? + key.len();
        let rest = &text[start..];
        let end = rest.find('"')?;
        Some(rest[..end].to_string())
    }

    fn write_json(path: &Path, value: &serde_json::Value) -> anyhow::Result<()> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(path, serde_json::to_string_pretty(value)? + "\n")
            .with_context(|| format!("write {}", path.display()))
    }

    pub fn run(cli: Cli) -> Result<i32> {
        // Must be called before any window / WebView2 object is created.
        // Without this Windows virtualizes the process at the system DPI,
        // making the webview bitmap blurry and leaving DPI-mismatched bands.
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
        let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        // WinRT for WinRT toasts on this UI thread.
        let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
        let (notify_aumid, notify_shortcut) = notify::ensure_app_identity(!cli.offscreen);

        let webui_root = find_webui_root(cli.webui_root.as_deref())
            .ok_or_else(|| anyhow!(
                "local webui/dist not found; pass --webui-root <path containing index.html>"
            ))?;
        let index_path = webui_root.join("index.html");
        let index_bytes = std::fs::metadata(&index_path)
            .map(|m| m.len())
            .unwrap_or(0);
        let build_id = index_build_id(&index_path);
        let (baseline_files, baseline_bytes) = count_files(&webui_root);

        let env_url = std::env::var("OC_EVOLUTION_URL")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let (url, url_source) = if let Some(url) = cli.url.clone() {
            (url, "cli")
        } else if let Some(url) = env_url {
            (url, "env")
        } else {
            let config_path = cli
                .config
                .clone()
                .or_else(config_override)
                .or_else(default_config_path);
            match config_path {
                Some(path) if path.is_file() => match read_config_url(&path) {
                    Ok(url) => (url, "config"),
                    Err(_) => match local_openclaw_gateway_url() {
                        Some(auto) => (auto, "detected"),
                        None => ("http://127.0.0.1:18789/".to_string(), "default"),
                    },
                },
                _ => match local_openclaw_gateway_url() {
                    Some(auto) => (auto, "detected"),
                    None => ("http://127.0.0.1:18789/".to_string(), "default"),
                },
            }
        };
        let origin = url_origin(&url)
            .ok_or_else(|| anyhow!("dashboard URL must be an absolute http(s) URL"))?;
        let mut parsed = url::Url::parse(&url).map_err(|e| anyhow!("invalid dashboard URL: {e}"))?;
        let redacted_url = redact_url(&url);
        // Strip any userinfo before navigation just in case (not expected).
        let _ = parsed.set_username("");
        let _ = parsed.set_password(None);
        let explicit_url = matches!(url_source, "cli" | "env");
        let last_agent_for_start = {
            let dir = cli
                .user_data_dir
                .clone()
                .or_else(default_user_data_dir)
                .unwrap_or_else(|| {
                    std::env::temp_dir().join("OpenClawWindow").join("WebView2")
                });
            read_last_agent_id(&dir)
        };
        // Entering the app: land on the new-session screen with the agent used
        // last time. Only when no explicit path was requested.
        if !explicit_url && (parsed.path() == "/" || parsed.path().is_empty()) {
            parsed.set_path(&start_route());
            if !last_agent_for_start.is_empty() {
                parsed.query_pairs_mut().append_pair("agent", &last_agent_for_start);
            }
        }

        let user_data_dir = cli
            .user_data_dir
            .clone()
            .or_else(default_user_data_dir)
            .unwrap_or_else(|| {
                std::env::temp_dir()
                    .join("OpenClawWindow")
                    .join("WebView2")
            });
        let _ = std::fs::create_dir_all(&user_data_dir);
        load_close_prefs(&user_data_dir);
        let (webui_root, data_version_active) =
            pick_webui_root_with_pack(&user_data_dir, webui_root);
        ACTIVE_WEBUI_ROOT.with(|slot| *slot.borrow_mut() = Some(webui_root.clone()));
        ACTIVE_DATA_VERSION.with(|slot| *slot.borrow_mut() = data_version_active.clone());
        if let Ok(mut slot) = UPDATE_USER_DIR.lock() {
            *slot = Some(user_data_dir.clone());
        }

        // Only hand the one-time bootstrap token to a fresh profile; once a
        // device credential exists the plain origin URL reconnects silently.
        if auth_ok_marker(&user_data_dir).is_file() && !explicit_url {
            strip_bootstrap_token(&mut parsed);
        }
        let probe_ok = probe_tcp(&url, std::time::Duration::from_millis(700));
        let force_setup = cli.setup
            || std::env::var("OC_EVOLUTION_SETUP")
                .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
                .unwrap_or(false);
        let setup_mode = force_setup || !probe_ok;
        let mut navigation_url = parsed.to_string();
        if setup_mode {
            if let Ok(mut su) = url::Url::parse(&format!("{origin}/__oce__/setup")) {
                su.query_pairs_mut().append_pair("url", parsed.as_str());
                su.query_pairs_mut().append_pair("probe", if probe_ok { "ok" } else { "fail" });
                navigation_url = su.to_string();
            }
        }
        let splash_theme = read_splash_theme(&user_data_dir);

        let overlay_template = include_str!("../../../../webui/overlay/evolution.js");
        let overlay_script = overlay_template
            .replace("__OC_EVOLUTION_REVISION__", REVISION)
            .replace("__OC_EVOLUTION_SETTLE_MS__", &cli.settle_ms.to_string())
            .replace(
                "__OC_HOST_OFFSCREEN__",
                if cli.offscreen { "true" } else { "false" },
            )
            .replace("__OC_WINDOW_LAYOUT__", &cli.window_layout)
            .replace(
                "__OC_CHROME_REVEAL__",
                if cli.chrome_reveal { "true" } else { "false" },
            )
            .replace(
                "__OC_NOTIFY_TEST__",
                if cli.notify_test { "true" } else { "false" },
            )
            .replace(
                "__OC_SPLASH_TEST__",
                if cli.splash_test { "true" } else { "false" },
            )
            .replace(
                "__OC_SPLASH_LIVE__",
                if cli.splash_live { "true" } else { "false" },
            )
            .replace(
                "__OC_SPLASH_THEME__",
                if splash_theme.is_empty() { "auto" } else { splash_theme.as_str() },
            )
            .replace(
                "__OC_USAGE_CARD__",
                if env_flag("OC_EVOLUTION_USAGE_CARD", true) { "true" } else { "false" },
            )
            .replace(
                "__OC_USAGE_PROVIDERS__",
                &std::env::var("OC_EVOLUTION_USAGE_PROVIDERS")
                    .unwrap_or_default()
                    .replace('\\', "\\\\")
                    .replace('"', "\\\"")
                    .replace('\n', " "),
            )
            .replace(
                "__OC_USAGE_IMPORT__",
                &read_usage_import(&user_data_dir)
                    .replace('\\', "\\\\")
                    .replace('"', "\\\"")
                    .replace('\n', " ")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_OPENCODE_KEY__",
                &std::env::var("OC_EVOLUTION_OPENCODE_API_KEY")
                    .unwrap_or_default()
                    .replace('\\', "\\\\")
                    .replace('"', "\\\"")
                    .replace('\n', " ")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_DIAG_OPEN_USAGE__",
                if env_flag("OC_EVOLUTION_DIAG_OPEN_USAGE", false) { "true" } else { "false" },
            )
            .replace(
                "__OC_AUDIO_SIM__",
                if env_flag("OC_EVOLUTION_AUDIO_SIM", false) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_FISHER_ON__",
                if env_flag("OC_EVOLUTION_FISHER", true) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_FISHER_COLOR__",
                &std::env::var("OC_EVOLUTION_FISHER_COLOR")
                    .unwrap_or_else(|_| "blue".to_string())
                    .replace('"', "")
                    .replace('\n', "")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_EVOLUTION_FISHER_SCALE__",
                &std::env::var("OC_EVOLUTION_FISHER_SCALE")
                    .unwrap_or_else(|_| "0".to_string())
                    .replace('"', "")
                    .replace('\n', "")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_EVOLUTION_FISHER_MIN_WIDTH__",
                &std::env::var("OC_EVOLUTION_FISHER_MIN_WIDTH")
                    .unwrap_or_else(|_| "760".to_string())
                    .replace('"', "")
                    .replace('\n', "")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_EVOLUTION_FISHER_SHIFT__",
                &std::env::var("OC_EVOLUTION_FISHER_SHIFT")
                    .unwrap_or_else(|_| "16".to_string())
                    .replace('"', "")
                    .replace('\n', "")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_EVOLUTION_TANK_ON__",
                if env_flag("OC_EVOLUTION_TANK", true) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_TANK_RIM__",
                &std::env::var("OC_EVOLUTION_TANK_RIM")
                    .unwrap_or_else(|_| "cork".to_string())
                    .replace('"', "")
                    .replace('\n', "")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_EVOLUTION_TANK_INTERVAL__",
                &std::env::var("OC_EVOLUTION_TANK_INTERVAL")
                    .unwrap_or_else(|_| "0".to_string())
                    .replace('"', "")
                    .replace('\n', "")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_EVOLUTION_DIAG_GAME__",
                if env_flag("OC_EVOLUTION_DIAG_GAME", false) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_PALM__",
                if env_flag("OC_EVOLUTION_PALM", true) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_PIXEL_ALWAYS__",
                if env_flag("OC_EVOLUTION_PIXEL_ALWAYS", false) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_PIXEL_DEFAULTS__",
                if env_flag("OC_EVOLUTION_PIXEL_DEFAULTS", false) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_ICON_FOLLOW__",
                if support::icon_follow_enabled() { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_COOK__",
                if env_flag("OC_EVOLUTION_COOK", true) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_TANK_SCALE__",
                &std::env::var("OC_EVOLUTION_TANK_SCALE")
                    .unwrap_or_else(|_| "0".to_string())
                    .replace('"', "")
                    .replace('\n', "")
                    .replace('\r', ""),
            )
            .replace(
                "__OC_EVOLUTION_TANK_CRITTERS__",
                if env_flag("OC_EVOLUTION_TANK_CRITTERS", true) { "true" } else { "false" },
            )
            .replace(
                "__OC_EVOLUTION_LOCALE__",
                &std::env::var("OC_EVOLUTION_LOCALE")
                    .unwrap_or_default()
                    .replace('"', "")
                    .replace('\n', " ")
                    .replace('\r', ""),
            );

        // COLORREF is 0x00BBGGRR.
        let window_bg: u32 = if splash_theme == "light" { 0x00F5_F4F4 } else { 0x0013_1113 };
        let webview_bg: (u8, u8, u8, u8) = if splash_theme == "light" {
            (0xF4, 0xF4, 0xF5, 0xFF)
        } else {
            (0x11, 0x11, 0x13, 0xFF)
        };
        let hinstance_mod = unsafe { GetModuleHandleW(None) }.context("GetModuleHandleW failed")?;
        let hinstance = windows::Win32::Foundation::HINSTANCE(hinstance_mod.0);
        let hwnd = create_window(&cli, hinstance, window_bg)?;
        install_window_icon(hwnd, &cli, &webui_root);
        if let Ok(mut slot) = ACTIVE_HWND_FOR_UPDATE.lock() {
            *slot = Some(hwnd.0 as isize);
        }
        // Offscreen test hook: allow the tray in tool windows so its add/icon-sync
        // path can be verified without popping a desktop window.
        if !cli.offscreen || env_flag("OC_EVOLUTION_TEST_TRAY", false) {
            tray::init(hwnd);
        }
        let parent = WinWindow(hwnd);

        let stats = Arc::new(Mutex::new(ServedStats::default()));
        let bridge: Rc<RefCell<BridgeState>> = Rc::new(RefCell::new(BridgeState::default()));

        let bridge_for_ipc = bridge.clone();
        let stats_for_ipc = stats.clone();
        let hwnd_for_ipc = hwnd;
        let theme_dir_for_ipc = user_data_dir.clone();
        let setup_config_for_ipc = config_write_path(cli.config.as_deref());
        let mut web_context = WebContext::new(Some(user_data_dir.clone()));
        let browser_args = concat!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection ",
            "--disable-background-networking --disable-component-update --disable-sync ",
            "--no-first-run --disable-default-apps --disk-cache-size=268435456"
        );
        let built = WebViewBuilder::new_with_web_context(&mut web_context)
            .with_url("about:blank")
            .with_additional_browser_args(browser_args)
            .with_general_autofill_enabled(false)
            .with_initialization_script(overlay_script.clone())
            .with_background_color(webview_bg)
            .with_visible(true)
            .with_focused(false)
            .with_ipc_handler(move |request: wry::http::Request<String>| {
                let body = request.body().to_string();
                let Ok(message) = serde_json::from_str::<serde_json::Value>(&body) else {
                    return;
                };
                let kind = message.get("type").and_then(|v| v.as_str()).unwrap_or("");
                let mut state = bridge_for_ipc.borrow_mut();
                match kind {
                    "setup-save" => {
                        let target = message
                            .get("url")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        let valid = (target.starts_with("http://") || target.starts_with("https://"))
                            && target.len() <= 2048
                            && url::Url::parse(&target).is_ok();
                        if valid {
                            if let Some(path) = setup_config_for_ipc.as_ref() {
                                if let Some(dir) = path.parent() {
                                    let _ = std::fs::create_dir_all(dir);
                                }
                                let payload = serde_json::json!({ "url": target }).to_string();
                                if std::fs::write(path, payload).is_ok() {
                                    state.setup_saved = Some(redact_url(&target));
                                    state.other_messages += 1;
                                }
                            }
                        }
                    }
                    "auth-ok" => {
                        let marker = auth_ok_marker(&theme_dir_for_ipc);
                        if !marker.is_file() {
                            let _ = std::fs::write(&marker, b"1");
                        }
                    }
                    "auth-lost" => {
                        let marker = auth_ok_marker(&theme_dir_for_ipc);
                        if marker.is_file() {
                            let _ = std::fs::remove_file(&marker);
                        }
                    }
                    "agent-changed" => {
                        let id = message.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                        if !id.is_empty() && id.len() <= 96 {
                            write_last_agent_id(&theme_dir_for_ipc, id);
                        }
                    }
                    "theme-changed" => {
                        let theme = message.get("theme").and_then(|v| v.as_str()).unwrap_or("");
                        if theme == "light" || theme == "dark" {
                            let path = splash_theme_path(&theme_dir_for_ipc);
                            let payload = format!("{{\"theme\":\"{theme}\"}}");
                            let stale = std::fs::read_to_string(&path)
                                .map(|text| text != payload)
                                .unwrap_or(true);
                            if stale {
                                let _ = std::fs::write(&path, payload);
                            }
                        }
                    }
                    "ping" => {
                        let request_id = message
                            .get("requestId")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        state.pings.push(request_id.clone());
                        let served = stats_for_ipc
                            .lock()
                            .map(|s| (s.files_served, s.index_served))
                            .unwrap_or((0, false));
                        let payload = serde_json::json!({
                            "type": "pong",
                            "ok": true,
                            "requestId": request_id,
                            "host": "rust-webview-host",
                            "hostVersion": env!("CARGO_PKG_VERSION"),
                            "revision": REVISION,
                            "baseline": "local-webui-dist",
                            "localIndexServed": served.1,
                            "localFilesServed": served.0,
                            "closeMode": close_mode_str(),
                            "pongAtMs": now_unix_ms(),
                        });
                        let webview = state.webview.clone();
                        if let Some(webview) = webview {
                            let text = HSTRING::from(payload.to_string());
                            match unsafe { webview.PostWebMessageAsJson(PCWSTR(text.as_ptr())) } {
                                Ok(()) => {
                                    state.pongs += 1;
                                    state.pong_ack = true;
                                    state.last_bridge_error = None;
                                }
                                Err(err) => {
                                    state.last_bridge_error = Some(format!("PostWebMessageAsJson: {err}"));
                                }
                            }
                        }
                    }
                    "selftest" => {
                        state.selftest = Some(message);
                    }
                    "window-drag" => {
                        if unsafe { IsZoomed(hwnd_for_ipc) }.as_bool() {
                            let _ = unsafe { ShowWindow(hwnd_for_ipc, SW_RESTORE) };
                        }
                        ncl_button(hwnd_for_ipc, HTCAPTION);
                    }
                    "window-minimize" => {
                        let _ = unsafe { ShowWindow(hwnd_for_ipc, SW_MINIMIZE) };
                    }
                    "window-toggle-maximize" => {
                        let was_max = unsafe { IsZoomed(hwnd_for_ipc) }.as_bool();
                        let cmd = if was_max { SW_RESTORE } else { SW_MAXIMIZE };
                        let _ = unsafe { ShowWindow(hwnd_for_ipc, cmd) };
                    }
                    "window-close" => {
                        let _ = unsafe {
                            PostMessageW(Some(hwnd_for_ipc), WM_CLOSE, WPARAM(0), LPARAM(0))
                        };
                    }
                    "usage-cache-set" => {
                        if let Some(data) = message.get("data") {
                            let path = theme_dir_for_ipc.join("usage-cache.json");
                            let _ = std::fs::write(&path, data.to_string());
                            state.other_messages += 1;
                        }
                    }
                    "usage-cache-get" => {
                        let path = theme_dir_for_ipc.join("usage-cache.json");
                        if let Ok(text) = std::fs::read_to_string(&path) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                                let payload =
                                    serde_json::json!({ "type": "usage-cache", "data": v }).to_string();
                                if let Some(webview) = state.webview.clone() {
                                    let hs = HSTRING::from(payload);
                                    let _ = unsafe {
                                        webview.PostWebMessageAsJson(PCWSTR(hs.as_ptr()))
                                    };
                                }
                            }
                        }
                    }
                    "set-close-mode" => {
                        let mode = message.get("mode").and_then(|v| v.as_str()).unwrap_or("");
                        if mode == "tray" || mode == "exit" {
                            let to_tray = mode == "tray";
                            CLOSE_TO_TRAY.store(to_tray, std::sync::atomic::Ordering::SeqCst);
                            save_close_prefs(&theme_dir_for_ipc, to_tray);
                            state.other_messages += 1;
                        }
                    }
                    "window-resize" => {
                        let edge = message
                            .get("edge")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let code = match edge {
                            "left" => HTLEFT,
                            "right" => HTRIGHT,
                            "top" => HTTOP,
                            "bottom" => HTBOTTOM,
                            "top-left" => HTTOPLEFT,
                            "top-right" => HTTOPRIGHT,
                            "bottom-left" => HTBOTTOMLEFT,
                            "bottom-right" => HTBOTTOMRIGHT,
                            _ => 0,
                        };
                        if code != 0 && !unsafe { IsZoomed(hwnd_for_ipc) }.as_bool() {
                            ncl_button(hwnd_for_ipc, code);
                        }
                    }
                    "notify-status" => {
                        let payload = serde_json::json!({
                            "type": "notify-status",
                            "aumid": support::aumid(),
                            "setting": notify::notifier_setting(),
                            "historyCount": notify::history_count(),
                        });
                        if let Some(webview) = state.webview.clone() {
                            let text = HSTRING::from(payload.to_string());
                            let _ = unsafe {
                                webview.PostWebMessageAsJson(PCWSTR(text.as_ptr()))
                            };
                        }
                    }
                    "query-window-state" => {
                        if let Some(webview) = state.webview.clone() {
                            post_window_state(hwnd_for_ipc, &webview);
                            let gate = AUDIO_GATE.with(|cell| *cell.borrow());
                            if let Some(gate) = gate {
                                post_audio_state(&webview, gate);
                            }
                        }
                    }
                    "opencode-usage" => {
                        let req_id = message
                            .get("id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let key = message
                            .get("key")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let hwnd_raw = hwnd_for_ipc.0 as isize;
                        std::thread::spawn(move || {
                            let payload = fetch_opencode_usage_curl(&req_id, &key);
                            if let Ok(mut slot) = QUOTA_RESULT.lock() {
                                *slot = Some(payload);
                            }
                            let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);
                            let _ = unsafe {
                                PostMessageW(Some(hwnd), WM_APP_QUOTA_RESULT, WPARAM(0), LPARAM(0))
                            };
                        });
                    }
                    "update-check" => {
                        let hwnd_raw = hwnd_for_ipc.0 as isize;
                        std::thread::spawn(move || {
                            let payload = update_check_payload();
                            if let Ok(mut slot) = UPDATE_RESULT.lock() {
                                *slot = Some(payload);
                            }
                            let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);
                            let _ = unsafe {
                                PostMessageW(Some(hwnd), WM_APP_UPDATE_RESULT, WPARAM(0), LPARAM(0))
                            };
                        });
                    }
                    "update-apply" => {
                        let target = message
                            .get("target")
                            .and_then(|v| v.as_str())
                            .unwrap_or("data")
                            .to_string();
                        let hwnd_raw = hwnd_for_ipc.0 as isize;
                        std::thread::spawn(move || {
                            let payload = apply_update_worker(&target);
                            if let Ok(mut slot) = UPDATE_RESULT.lock() {
                                *slot = Some(payload);
                            }
                            let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);
                            let _ = unsafe {
                                PostMessageW(Some(hwnd), WM_APP_UPDATE_RESULT, WPARAM(0), LPARAM(0))
                            };
                        });
                    }
                    "update-set-token" => {
                        let token = message
                            .get("token")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        save_update_token(&token);
                        state.other_messages += 1;
                    }
                    "notify" => {
                        let title = message
                            .get("title")
                            .and_then(|v| v.as_str())
                            .unwrap_or("OpenClaw")
                            .to_string();
                        let body = message
                            .get("body")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let silent = message
                            .get("silent")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        let event = message
                            .get("event")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        match notify::show_toast(hwnd_for_ipc, &title, &body, silent) {
                            Ok(()) => {
                                state.notify_events.push(serde_json::json!({
                                    "ok": true,
                                    "event": event,
                                    "titleBytes": title.len(),
                                    "bodyBytes": body.len(),
                                    "silent": silent,
                                    "atMs": now_unix_ms(),
                                }));
                                state.notify_ready = true;
                            }
                            Err(err) => {
                                let text = format!("{err:#}");
                                state.notify_errors.push(text.clone());
                                state.notify_events.push(serde_json::json!({
                                    "ok": false,
                                    "event": event,
                                    "error": text,
                                    "atMs": now_unix_ms(),
                                }));
                            }
                        }
                    }
                    "window-icon-set" => {
                        let ico = message.get("ico").and_then(|v| v.as_str()).unwrap_or("");
                        let label = message
                            .get("label")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let payload = ico.split_once(',').map(|(_, b)| b).unwrap_or(ico);
                        use base64::Engine as _;
                        match base64::engine::general_purpose::STANDARD.decode(payload) {
                            Ok(bytes) if !bytes.is_empty() && bytes.len() <= 4 * 1024 * 1024 => {
                                match set_window_icon_from_bytes(hwnd_for_ipc, &bytes) {
                                    Ok(()) => {
                                        state.icon_updates += 1;
                                        state.last_icon_label = Some(label);
                                        state.last_icon_bytes = bytes.len();
                                        state.last_icon_error = None;
                                        let previous_icon =
                                            std::fs::read(notify::icon_cache_path()).ok();
                                        if !OFFSCREEN_MODE.load(Ordering::Relaxed) {
                                            match notify::write_icon_cache(&bytes) {
                                                Ok(Some(icon_path)) => {
                                                    if let Err(err) =
                                                        notify::refresh_shortcut_icon(&icon_path)
                                                    {
                                                        state.last_icon_error =
                                                            Some(format!("shortcut icon: {err:#}"));
                                                    }
                                                    let icon_changed = previous_icon
                                                        .as_deref()
                                                        .map(|old| {
                                                            !notify::same_primary_icon(old, &bytes)
                                                        })
                                                        .unwrap_or(false);
                                                    if icon_changed
                                                        && dock_refresh_enabled()
                                                        && my_dock_finder_running()
                                                    {
                                                        let _ = unsafe {
                                                            SetTimer(
                                                                Some(hwnd_for_ipc),
                                                                ICON_RELAUNCH_TIMER_ID,
                                                                900,
                                                                None,
                                                            )
                                                        };
                                                    }
                                                }
                                                Ok(None) => {
                                                    state.last_icon_error = Some(
                                                        "icon cache: rejected invalid ICO payload"
                                                            .to_string(),
                                                    );
                                                }
                                                Err(err) => {
                                                    state.last_icon_error =
                                                        Some(format!("icon cache: {err:#}"));
                                                }
                                            }
                                        }
                                        refresh_taskbar_button(hwnd_for_ipc);
                                        if !OFFSCREEN_MODE.load(Ordering::Relaxed) {
                                            // Explorer may rebuild the taskbar
                                            // button from a cached shortcut icon
                                            // if DeleteTab/AddTab runs before the
                                            // shortcut refresh propagates; retry.
                                            let _ = unsafe {
                                                SetTimer(
                                                    Some(hwnd_for_ipc),
                                                    ICON_REFRESH_TIMER_ID,
                                                    300,
                                                    None,
                                                )
                                            };
                                        }
                                    }
                                    Err(err) => {
                                        state.last_icon_error = Some(format!("{err:#}"));
                                    }
                                }
                            }
                            Ok(_) => {
                                state.last_icon_error =
                                    Some("window-icon-set: empty or oversized icon".to_string());
                            }
                            Err(err) => {
                                state.last_icon_error =
                                    Some(format!("window-icon-set base64: {err}"));
                            }
                        }
                    }
                    _ => {
                        state.other_messages += 1;
                    }
                }
            })
            .build(&parent)
            .map_err(|e| anyhow!("create WebView2 host: {e}"))?;
        let view = built;
        {
            let mut state = bridge.borrow_mut();
            state.webview = Some(view.webview());
        }
        ACTIVE_WEBVIEW.with(|slot| {
            *slot.borrow_mut() = Some(view.webview());
        });
        ACTIVE_CONTROLLER.with(|slot| {
            *slot.borrow_mut() = Some(view.controller());
        });

        if cli.offscreen {
            apply_offscreen_bounds(&view, cli.width, cli.height);
        } else if let Ok(c2) = view.controller().cast::<ICoreWebView2Controller2>() {
            unsafe {
                let _ = c2.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                    A: webview_bg.3,
                    R: webview_bg.0,
                    G: webview_bg.1,
                    B: webview_bg.2,
                });
            }
            sync_webview_bounds(hwnd);
        }

        install_local_baseline(&view, &webui_root, &origin, stats.clone())?;

        if !cli.offscreen && audio::reactive_enabled() {
            AUDIO_MONITOR.with(|slot| {
                *slot.borrow_mut() = Some(audio::Monitor::start(hwnd));
            });
            let _ = unsafe { SetTimer(Some(hwnd), AUDIO_GATE_TIMER_ID, 250, None) };
            audio_refresh_gate(hwnd);
        }

        let started = Instant::now();
        view.load_url(&navigation_url)
            .context("WebView load_url failed")?;

        let mut capture_result: Option<serde_json::Value> = None;
        let mut dom_result: Option<serde_json::Value> = None;
        let mut errors: Vec<String> = Vec::new();
        let mut timed_out = false;
        let mut exited_by_quit = false;
        let mut summary_written = false;

        if cli.offscreen {
            let deadline = Instant::now() + Duration::from_millis(cli.timeout_ms);
            loop {
                if pump_pending_messages() {
                    exited_by_quit = true;
                    break;
                }
                let has_selftest = bridge.borrow().selftest.is_some();
                if has_selftest {
                    // Let the final paint settle after the JS selftest delay.
                    let _ = pump_until(Duration::from_millis(350), || false);
                    if let Some(capture_path) = &cli.capture {
                        match capture_preview(&view.webview(), capture_path) {
                            Ok(bytes) => {
                                capture_result = Some(serde_json::json!({
                                    "path": capture_path.display().to_string(),
                                    "bytes": bytes,
                                    "requested": true,
                                    "written": true,
                                }));
                            }
                            Err(err) => {
                                errors.push(format!("capture: {err}"));
                                capture_result = Some(serde_json::json!({
                                    "path": capture_path.display().to_string(),
                                    "requested": true,
                                    "written": false,
                                    "error": err.to_string(),
                                }));
                            }
                        }
                    }
                    if let Some(dom_path) = &cli.dom {
                        match execute_script(&view.webview(), "document.documentElement.outerHTML") {
                            Ok(html) => {
                                if let Some(parent) = dom_path.parent() {
                                    let _ = std::fs::create_dir_all(parent);
                                }
                                match std::fs::write(dom_path, html.as_bytes()) {
                                    Ok(()) => {
                                        dom_result = Some(serde_json::json!({
                                            "path": dom_path.display().to_string(),
                                            "bytes": html.len(),
                                            "requested": true,
                                            "written": true,
                                        }));
                                    }
                                    Err(err) => {
                                        errors.push(format!("dom write: {err}"));
                                        dom_result = Some(serde_json::json!({
                                            "path": dom_path.display().to_string(),
                                            "requested": true,
                                            "written": false,
                                            "error": err.to_string(),
                                        }));
                                    }
                                }
                            }
                            Err(err) => {
                                errors.push(format!("dom: {err}"));
                                dom_result = Some(serde_json::json!({
                                    "path": dom_path.display().to_string(),
                                    "requested": true,
                                    "written": false,
                                    "error": err.to_string(),
                                }));
                            }
                        }
                    }
                    if cli.notify_test {
                        // The overlay's notifySelfCheck() sends a toast through
                        // the normal JS -> host path when the bridge works.
                        let sent_by_page = bridge
                            .borrow()
                            .notify_events
                            .iter()
                            .any(|e| e.get("ok").and_then(|v| v.as_bool()).unwrap_or(false));
                        if !sent_by_page {
                            if let Err(err) = notify::show_toast(
                                hwnd,
                                "OpenClaw Evolution",
                                "桌面通知测试",
                                false,
                            ) {
                                errors.push(format!("notify-test: {err:#}"));
                            }
                        }
                        let _ = pump_until(Duration::from_millis(900), || false);
                    }
                    break;
                }
                if Instant::now() >= deadline {
                    timed_out = true;
                    errors.push(format!("timeout after {} ms", cli.timeout_ms));
                    if let Some(capture_path) = &cli.capture {
                        match capture_preview(&view.webview(), capture_path) {
                            Ok(bytes) => {
                                capture_result = Some(serde_json::json!({
                                    "path": capture_path.display().to_string(),
                                    "bytes": bytes,
                                    "requested": true,
                                    "written": true,
                                    "after_timeout": true,
                                }));
                            }
                            Err(err) => errors.push(format!("capture(timeout): {err}")),
                        }
                    }
                    break;
                }
                std::thread::sleep(Duration::from_millis(12));
            }
        } else {
            let mut msg = MSG::default();
            loop {
                let got = unsafe { GetMessageW(&mut msg, None, 0, 0) };
                if !got.as_bool() {
                    exited_by_quit = true;
                    break;
                }
                if msg.message == WM_QUIT {
                    exited_by_quit = true;
                    break;
                }
                unsafe {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        }

        AUDIO_MONITOR.with(|slot| {
            slot.borrow_mut().take();
        });
        let _ = unsafe { KillTimer(Some(hwnd), AUDIO_GATE_TIMER_ID) };

        let elapsed_ms = started.elapsed().as_millis() as u64;
        let stats_snapshot = stats.lock().map(|s| ServedStats {
            index_served: s.index_served,
            files_served: s.files_served,
            bytes_served: s.bytes_served,
            paths_sample: s.paths_sample.clone(),
            blocked_upgrades: s.blocked_upgrades,
            setup_served: s.setup_served,
        }).unwrap_or_default();
        let bridge_state = bridge.borrow();
        let selftest = bridge_state.selftest.clone();
        let pings_received = bridge_state.pings.len() as u64;
        let pongs_sent = bridge_state.pongs;
        let pong_ack = bridge_state.pong_ack;
        let bridge_js_pong = selftest
            .as_ref()
            .and_then(|s| s.pointer("/marker/pong"))
            .map(|v| !v.is_null())
            .unwrap_or(false);
        let selftest_ok = selftest.is_some();
        let capture_ok = match &cli.capture {
            Some(path) => path.is_file(),
            None => true,
        };
        let dom_ok = match &cli.dom {
            Some(path) => path.is_file(),
            None => true,
        };
        let setup_ok = setup_mode && stats_snapshot.setup_served;
        let ok = (selftest_ok
            && stats_snapshot.index_served
            && pings_received > 0
            && pongs_sent > 0
            && pong_ack
            && bridge_js_pong
            && capture_ok
            && dom_ok
            && !timed_out
            && errors.is_empty())
            || (setup_ok && dom_ok && !timed_out && errors.is_empty());

        let summary = serde_json::json!({
            "ok": ok,
            "host": {
                "name": "rust-webview-host",
                "version": env!("CARGO_PKG_VERSION"),
                "revision": REVISION,
            },
            "mode": if cli.offscreen { "offscreen" } else { "window" },
            "window_layout": cli.window_layout,
            "chrome_reveal": cli.chrome_reveal,
            "loaded_url": redacted_url,
            "url_source": url_source,
            "tray": {
                "active": tray::active(),
                "closeMode": close_mode_str(),
            },
            "setup": {
                "mode": setup_mode,
                "probe_ok": probe_ok,
                "force": force_setup,
                "saved_url": bridge_state.setup_saved,
            },
            "webui": {
                "root": webui_root.display().to_string(),
                "data_version": data_version_active,
                "baseline": "local-webui-dist",
                "index_bytes": index_bytes,
                "index_build_id": build_id,
                "files": baseline_files,
                "bytes": baseline_bytes,
                "overlay_script_bytes": overlay_script.len(),
            },
            "local_assets": {
                "intercepted": true,
                "origin": origin,
                "index_served": stats_snapshot.index_served,
                "files_served": stats_snapshot.files_served,
                "bytes_served": stats_snapshot.bytes_served,
                "paths_sample": stats_snapshot.paths_sample,
                "blocked_upgrades": stats_snapshot.blocked_upgrades,
                "setup_served": stats_snapshot.setup_served,
            },
            "notify": {
                "aumid": notify_aumid,
                "shortcut": notify_shortcut,
                "setting": notify::notifier_setting(),
                "historyCount": notify::history_count(),
                "events": bridge_state.notify_events,
                "errors": bridge_state.notify_errors,
            },
            "bridge": {
                "channel": "window.chrome.webview.postMessage -> window.chrome.webview.addEventListener('message')",
                "pings_received": pings_received,
                "pongs_sent": pongs_sent,
                "pong_ack": pong_ack,
                "js_pong_received": bridge_js_pong,
                "request_ids": bridge_state.pings,
                "other_messages": bridge_state.other_messages,
                "last_error": bridge_state.last_bridge_error,
                "icon_updates": bridge_state.icon_updates,
                "last_icon_label": bridge_state.last_icon_label,
                "last_icon_bytes": bridge_state.last_icon_bytes,
                "last_icon_error": bridge_state.last_icon_error,
            },
            "page": selftest,
            "capture": capture_result,
            "dom": dom_result,
            "events": {
                "exited_by_quit": exited_by_quit,
                "timed_out": timed_out,
            },
            "viewport": { "width": cli.width, "height": cli.height },
            "elapsed_ms": elapsed_ms,
            "errors": errors,
        });

        if let Some(summary_path) = &cli.summary {
            if let Err(err) = write_json(summary_path, &summary) {
                eprintln!("webview-host: summary write failed: {err:#}");
            } else {
                summary_written = true;
            }
        }
        if cli.offscreen && cli.summary.is_none() {
            println!("{}", serde_json::to_string(&summary)?);
        }

        drop(view);
        unsafe {
            let _ = DestroyWindow(hwnd);
        }
        // Flush any posted WM_QUIT left by DestroyWindow.
        let _ = pump_pending_messages();

        if cli.offscreen {
            if summary_written || cli.summary.is_none() {
                println!(
                    "webview-host: {} mode=offscreen local_index={} files={} pings={} pongs={} capture={} elapsed_ms={}",
                    if ok { "OK" } else { "FAIL" },
                    stats_snapshot.index_served,
                    stats_snapshot.files_served,
                    pings_received,
                    pongs_sent,
                    capture_ok,
                    elapsed_ms
                );
            }
            Ok(if ok { 0 } else { 1 })
        } else {
            Ok(0)
        }
    }
}
