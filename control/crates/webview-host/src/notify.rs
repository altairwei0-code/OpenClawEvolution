//! Windows desktop notifications (WinRT Toast) for the WebView2 host.
//!
//! Unpackaged Win32 apps can raise toasts when the process carries an explicit
//! AppUserModelID and a Start Menu shortcut exists with the matching
//! `System.AppUserModel.ID` property. We create/update that shortcut on start
//! (no COM activator is needed for a plain body-only toast).

use anyhow::{anyhow, Context, Result};
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
use windows::Win32::System::Com::{
    CoCreateInstance, CoTaskMemAlloc, CoTaskMemFree, IBindCtx, IPersistFile, CLSCTX_INPROC_SERVER,
    STGM_READWRITE,
};
use windows::Win32::System::Variant::VT_LPWSTR;
use windows::Win32::UI::Shell::PropertiesSystem::{
    IPropertyStore, SHGetPropertyStoreFromParsingName, GPS_READWRITE,
};
use windows::Win32::UI::Shell::{
    SetCurrentProcessExplicitAppUserModelID, ShellLink, SHGetKnownFolderPath, FOLDERID_Programs,
    IShellLinkW, KF_FLAG_DEFAULT,
};
use windows::Win32::UI::WindowsAndMessaging::PostMessageW;

use crate::support::{aumid as app_aumid, icon_follow_enabled, is_unc_path, shortcut_name, toast_xml};

pub const WM_APP_NOTIFY_ACTIVATE: u32 = 0x8000 + 43;

fn wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

fn start_menu_shortcut_path() -> Result<PathBuf> {
    let raw = unsafe { SHGetKnownFolderPath(&FOLDERID_Programs, KF_FLAG_DEFAULT, None) }
        .context("SHGetKnownFolderPath(FOLDERID_Programs)")?;
    let mut len = 0usize;
    unsafe {
        while *raw.0.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(raw.0, len);
        let path = PathBuf::from(String::from_utf16_lossy(slice));
        CoTaskMemFree(Some(raw.0 as *const _));
        Ok(path.join(shortcut_name()))
    }
}

/// Write `System.AppUserModel.ID` into an existing .lnk file.
fn tag_shortcut_aumid(path: &Path) -> Result<()> {
    let path_w = wide(&path.to_string_lossy());
    let store: IPropertyStore = unsafe {
        SHGetPropertyStoreFromParsingName(
            PCWSTR(path_w.as_ptr()),
            None::<&IBindCtx>,
            GPS_READWRITE,
        )
    }
    .context("SHGetPropertyStoreFromParsingName(shortcut)")?;

    // PROPVARIANT holding a heap-allocated UTF-16 string (VT_LPWSTR).
    let aumid_w = wide(&app_aumid());
    let bytes = aumid_w.len() * std::mem::size_of::<u16>();
    let mem = unsafe { CoTaskMemAlloc(bytes) };
    if mem.is_null() {
        return Err(anyhow!("CoTaskMemAlloc failed"));
    }
    unsafe {
        std::ptr::copy_nonoverlapping(aumid_w.as_ptr(), mem as *mut u16, aumid_w.len());
    }
    use windows::Win32::System::Com::StructuredStorage::{
        PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
    };
    let mut pv = PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: std::mem::ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_LPWSTR,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 {
                    pwszVal: PWSTR(mem as *mut u16),
                },
            }),
        },
    };
    let set = unsafe { store.SetValue(&PKEY_AppUserModel_ID, &pv) };
    let commit = unsafe { store.Commit() };
    let _ = unsafe { PropVariantClear(&mut pv) };
    set.context("IPropertyStore::SetValue(AppUserModel.ID)")?;
    commit.context("IPropertyStore::Commit")?;
    // Read back to confirm the property really persisted.
    let mut ok = false;
    if let Ok(mut back) = unsafe { store.GetValue(&PKEY_AppUserModel_ID) } {
        unsafe {
            if back.Anonymous.Anonymous.vt == VT_LPWSTR {
                let ptr = back.Anonymous.Anonymous.Anonymous.pwszVal;
                if !ptr.is_null() {
                    let mut len = 0usize;
                    while *ptr.0.add(len) != 0 {
                        len += 1;
                    }
                    let text = String::from_utf16_lossy(std::slice::from_raw_parts(ptr.0, len));
                    ok = text == app_aumid();
                }
            }
            let _ = PropVariantClear(&mut back);
        }
    }
    if !ok {
        return Err(anyhow!("AUMID readback mismatch on shortcut"));
    }
    Ok(())
}

const SHCNE_UPDATEITEM: i32 = 0x0000_2000;
const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;
const SHCNF_PATHW: u32 = 0x0005;
const SHCNF_IDLIST: u32 = 0x0000;

#[link(name = "shell32")]
unsafe extern "system" {
    fn SHChangeNotify(
        event_id: i32,
        flags: u32,
        item1: *const core::ffi::c_void,
        item2: *const core::ffi::c_void,
    );
}

fn notify_shell_item_changed(path: &Path) {
    let w = wide(&path.to_string_lossy());
    unsafe {
        SHChangeNotify(
            SHCNE_UPDATEITEM,
            SHCNF_PATHW,
            w.as_ptr() as *const core::ffi::c_void,
            std::ptr::null(),
        );
    }
}

/// Stable on-disk ICO for the window / taskbar / shortcut icon. Living outside
/// the (frequently replaced) exe keeps the shell icon alive across rebuilds and
/// keeps it off WSL / UNC paths where the shell cannot read icons.
pub fn icon_cache_path() -> PathBuf {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        if !local.trim().is_empty() {
            return PathBuf::from(local)
                .join("OpenClawEvolution")
                .join("agent.ico");
        }
    }
    std::env::temp_dir().join("OpenClawEvolution").join("agent.ico")
}

/// Startup icon for a normal launch: the last captured local agent avatar
/// (its versioned ICO when present, else the stable fallback). Returns None
/// on the very first launch, before any avatar has been cached, or when icon
/// following is explicitly disabled; callers then use the bundled OpenClaw
/// logo.
pub fn startup_icon_path() -> Option<PathBuf> {
    if !icon_follow_enabled() {
        return None;
    }
    let stable = icon_cache_path();
    let bytes = std::fs::read(&stable).ok()?;
    if !is_valid_ico(&bytes) {
        return None;
    }
    let versioned = versioned_icon_path(&bytes);
    if versioned.is_file() {
        Some(versioned)
    } else {
        Some(stable)
    }
}

/// Minimal ICONDIR sanity check so a truncated/partial file never becomes the
/// shortcut icon (that shows up as the Windows "?" placeholder).
pub fn is_valid_ico(bytes: &[u8]) -> bool {
    if bytes.len() < 6 + 16 {
        return false;
    }
    let reserved = u16::from_le_bytes([bytes[0], bytes[1]]);
    let kind = u16::from_le_bytes([bytes[2], bytes[3]]);
    let count = u16::from_le_bytes([bytes[4], bytes[5]]);
    reserved == 0 && kind == 1 && count > 0 && (bytes.len() as u64) <= 8 * 1024 * 1024
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

/// Largest ICO frame (normally the 256px PNG). Canvas downscaling can produce
/// tiny compressor differences in the small frames between page loads while
/// the 256px frame stays byte-identical; keying the cache on the largest frame
/// keeps restart idempotent (no shortcut rewrite when the avatar did not
/// actually change).
fn ico_primary_frame(bytes: &[u8]) -> Option<&[u8]> {
    if bytes.len() < 6 {
        return None;
    }
    let count = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;
    if 6 + count * 16 > bytes.len() {
        return None;
    }
    let mut best: Option<(u16, usize, usize)> = None;
    for i in 0..count {
        let entry = 6 + i * 16;
        let width = bytes[entry] as u16;
        let width = if width == 0 { 256 } else { width };
        let size = u32::from_le_bytes(bytes[entry + 8..entry + 12].try_into().ok()?) as usize;
        let offset = u32::from_le_bytes(bytes[entry + 12..entry + 16].try_into().ok()?) as usize;
        if offset.checked_add(size)? > bytes.len() {
            continue;
        }
        if best.map(|(best_w, _, _)| width > best_w).unwrap_or(true) {
            best = Some((width, size, offset));
        }
    }
    best.map(|(_, size, offset)| &bytes[offset..offset + size])
}

/// Versioned cache path for one avatar ICO. The shortcut and taskbar/dock icon
/// caches key on the icon path, so changing the path when the bytes change is
/// what actually makes them re-read the image.
fn versioned_icon_path(bytes: &[u8]) -> PathBuf {
    let key = ico_primary_frame(bytes).unwrap_or(bytes);
    icon_cache_path().with_file_name(format!("agent-{:016x}.ico", fnv1a64(key)))
}

/// Stable identity of an ICO (hash of its primary/largest frame). Used to tell
/// a real avatar change apart from tiny per-render differences in small frames.
pub fn icon_primary_hash(bytes: &[u8]) -> u64 {
    fnv1a64(ico_primary_frame(bytes).unwrap_or(bytes))
}

pub fn same_primary_icon(a: &[u8], b: &[u8]) -> bool {
    icon_primary_hash(a) == icon_primary_hash(b)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| anyhow!("icon path has no parent: {}", path.display()))?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "agent.ico".to_string());
    let tmp = parent.join(format!(".{}.{}.tmp", name, std::process::id()));
    std::fs::write(&tmp, bytes).with_context(|| format!("write {}", tmp.display()))?;
    let mut last_err = None;
    for attempt in 0..6 {
        match std::fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = Some(err);
                if attempt < 5 {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
            }
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Err(anyhow!(
        "commit {}: {}",
        path.display(),
        last_err.map(|e| e.to_string()).unwrap_or_default()
    ))
}

fn write_if_changed(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Ok(existing) = std::fs::read(path) {
        if existing == bytes {
            return Ok(());
        }
    }
    atomic_write(path, bytes)
}

fn prune_versioned_icons(keep: &Path) {
    let Some(dir) = keep.parent() else { return };
    let keep_name = keep
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut older: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == keep_name {
            continue;
        }
        let Some(rest) = name.strip_prefix("agent-") else { continue };
        let raw = rest.as_bytes();
        if raw.len() != 20
            || !raw.ends_with(b".ico")
            || !raw[..16].iter().all(|b| b.is_ascii_hexdigit())
        {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            older.push((
                meta.modified().unwrap_or(std::time::UNIX_EPOCH),
                entry.path(),
            ));
        }
    }
    // Keep the current icon plus a few recent versions; the previous path may
    // still be referenced by a shortcut or a running instance for a moment.
    if older.len() <= 4 {
        return;
    }
    older.sort_by_key(|(time, _)| *time);
    let remove = older.len() - 4;
    for (_, path) in older.into_iter().take(remove) {
        let _ = std::fs::remove_file(path);
    }
}

/// Atomic write: temp file in the same directory + rename. Explorer frequently
/// polls the icon while the app writes it, so a half-written file would be
/// cached as "?" instead of the avatar. Returns the versioned ICO path used by
/// the shortcut so Windows/Dock shell icon caches see a new key on every
/// avatar change.
pub fn write_icon_cache(bytes: &[u8]) -> Result<Option<PathBuf>> {
    if !is_valid_ico(bytes) {
        return Ok(None);
    }
    let path = icon_cache_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let versioned = versioned_icon_path(bytes);
    if versioned.is_file() {
        // Same primary avatar pixels: keep the existing versioned file (and
        // its stable path/mtime) so the shortcut refresh can skip, but keep
        // the stable startup fallback in sync with the last active avatar.
        write_if_changed(&path, bytes)?;
        return Ok(Some(versioned));
    }
    write_if_changed(&path, bytes)?;
    write_if_changed(&versioned, bytes)?;
    prune_versioned_icons(&versioned);
    Ok(Some(versioned))
}

/// Point the Start Menu shortcut at the cached icon (used by the taskbar,
/// pinned entries, third-party docks and toast notifications).
fn icon_state_path() -> PathBuf {
    icon_cache_path().with_file_name("icon-state.txt")
}

fn save_shortcut_atomically(persist: &IPersistFile, path: &Path) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| anyhow!("shortcut path has no parent: {}", path.display()))?;
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "shortcut".to_string());
    let tmp = parent.join(format!("{}.{}.tmp.lnk", stem, std::process::id()));
    let tmp_w = wide(&tmp.to_string_lossy());
    if let Err(err) = unsafe { persist.Save(PCWSTR(tmp_w.as_ptr()), true) } {
        let _ = std::fs::remove_file(&tmp);
        return Err(err).context("IPersistFile::Save(temp shortcut)");
    }
    if let Err(err) = tag_shortcut_aumid(&tmp) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(_) => {
            // Explorer can briefly hold the .lnk open; fall back to an in-place
            // save rather than leaving the icon stale.
            let _ = std::fs::remove_file(&tmp);
            let path_w = wide(&path.to_string_lossy());
            unsafe { persist.Save(PCWSTR(path_w.as_ptr()), true) }
                .context("IPersistFile::Save(shortcut)")?;
            tag_shortcut_aumid(path)?;
            Ok(())
        }
    }
}

pub fn refresh_shortcut_icon(icon: &Path) -> Result<()> {
    let path = start_menu_shortcut_path()?;
    if !path.is_file() || !icon.is_file() {
        return Ok(());
    }
    // Skip identical rewrites: touching the .lnk on every launch drops the
    // pinned-button icon until Explorer re-reads it.
    let state_path = icon_state_path();
    let icon_size = std::fs::metadata(icon).map(|m| m.len()).unwrap_or(0);
    let icon_mtime = std::fs::metadata(icon)
        .and_then(|m| m.modified())
        .map(|t| {
            t.duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0)
        })
        .unwrap_or(0);
    let shortcut_mtime = std::fs::metadata(&path)
        .and_then(|m| m.modified())
        .map(|t| {
            t.duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0)
        })
        .unwrap_or(0);
    // Include the .lnk mtime: if ensure_start_menu_shortcut rewrote the link
    // (e.g. target repair) its icon may be back at the stable fallback path
    // even though the icon bytes themselves did not change.
    let stamp = format!(
        "{}|{}|{}|{}",
        icon.display(),
        icon_size,
        icon_mtime,
        shortcut_mtime
    );
    if let Ok(prev) = std::fs::read_to_string(&state_path) {
        if prev.trim() == stamp {
            return Ok(());
        }
    }
    let exe = std::env::current_exe().context("current_exe")?;
    let exe_unc = is_unc_path(&exe);
    let link: IShellLinkW =
        unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }
            .context("CoCreateInstance(ShellLink)")?;
    let persist: IPersistFile = link.cast().context("cast IShellLinkW -> IPersistFile")?;
    let path_w = wide(&path.to_string_lossy());
    let loaded = unsafe { persist.Load(PCWSTR(path_w.as_ptr()), STGM_READWRITE) }.is_ok();
    if !loaded && exe_unc {
        // No safe local target to write; never point the shortcut at a WSL UNC
        // executable just because the shell-icon refresh fired.
        return Ok(());
    }
    if loaded && !exe_unc {
        let exe_w = wide(&exe.to_string_lossy());
        let exe_dir = exe
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_default();
        let dir_w = wide(&exe_dir.to_string_lossy());
        unsafe {
            link.SetPath(PCWSTR(exe_w.as_ptr()))?;
            link.SetWorkingDirectory(PCWSTR(dir_w.as_ptr()))?;
        }
    } else if !loaded && !exe_unc {
        let exe_w = wide(&exe.to_string_lossy());
        let exe_dir = exe
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_default();
        let dir_w = wide(&exe_dir.to_string_lossy());
        let desc_w = wide("OpenClaw Evolution desktop notifications");
        unsafe {
            link.SetPath(PCWSTR(exe_w.as_ptr()))?;
            link.SetWorkingDirectory(PCWSTR(dir_w.as_ptr()))?;
            link.SetDescription(PCWSTR(desc_w.as_ptr()))?;
        }
    }
    let icon_w = wide(&icon.to_string_lossy());
    unsafe { link.SetIconLocation(PCWSTR(icon_w.as_ptr()), 0) }
        .context("IShellLinkW::SetIconLocation")?;
    save_shortcut_atomically(&persist, &path)?;
    let _ = std::fs::write(&state_path, stamp);
    notify_shell_item_changed(&path);
    notify_shell_item_changed(icon);
    // Also tell shell consumers (taskbar, third-party docks) to re-read their
    // icon caches for this shortcut/app. Only fires when the avatar changed.
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
    Ok(())
}

/// Create (or refresh) the Start Menu shortcut used by toast activation.
fn shortcut_state_path() -> PathBuf {
    icon_cache_path().with_file_name("shortcut-state.txt")
}

pub fn ensure_start_menu_shortcut() -> Result<String> {
    let path = start_menu_shortcut_path()?;
    let exe = std::env::current_exe().context("current_exe")?;
    if is_unc_path(&exe) {
        if path.is_file() {
            // Keep the existing local-target shortcut intact; the running exe
            // came from a WSL build directory, which the shell cannot use.
            return Ok(path.to_string_lossy().to_string());
        }
        return Err(anyhow!(
            "refusing to create a shortcut targeting UNC executable {}",
            exe.display()
        ));
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Some(parent) = icon_cache_path().parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    // Rewriting the .lnk on every launch makes Explorer drop the pinned icon
    // until it re-reads the file, so skip when nothing changed.
    // When following the agent avatar, the shortcut points at the cached
    // agent.ico; until the first avatar is captured (or when following is
    // disabled) it falls back to the exe's embedded OpenClaw logo.
    let icon_target = startup_icon_path().unwrap_or_else(|| exe.clone());
    let desired_stamp = format!(
        "{}|{}|{}",
        exe.display(),
        icon_target.display(),
        app_aumid()
    );
    if path.is_file() {
        if let Ok(prev) = std::fs::read_to_string(shortcut_state_path()) {
            if prev.trim() == desired_stamp {
                return Ok(path.to_string_lossy().to_string());
            }
        }
    }
    let exe_dir = exe
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_default();

    let link: IShellLinkW =
        unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }
            .context("CoCreateInstance(ShellLink)")?;
    let exe_w = wide(&exe.to_string_lossy());
    let dir_w = wide(&exe_dir.to_string_lossy());
    let desc_w = wide("OpenClaw Evolution desktop notifications");
    unsafe {
        link.SetPath(PCWSTR(exe_w.as_ptr()))?;
        link.SetWorkingDirectory(PCWSTR(dir_w.as_ptr()))?;
        link.SetDescription(PCWSTR(desc_w.as_ptr()))?;
        let icon_w = wide(&icon_target.to_string_lossy());
        link.SetIconLocation(PCWSTR(icon_w.as_ptr()), 0)?;
    }
    let persist: IPersistFile = link.cast().context("cast IShellLinkW -> IPersistFile")?;
    save_shortcut_atomically(&persist, &path)?;
    let _ = std::fs::write(shortcut_state_path(), &desired_stamp);
    notify_shell_item_changed(&path);
    Ok(path.to_string_lossy().to_string())
}

/// Set the process AppUserModelID and (optionally) install the matching Start Menu shortcut.
/// Offscreen/test runs pass `install_shortcut = false` so they never hijack the
/// user's real Start Menu shortcut to a temporary test exe.
pub fn ensure_app_identity(install_shortcut: bool) -> (String, Option<String>) {
    let aumid_value = app_aumid();
    let aumid_w = wide(&aumid_value);
    let _ = unsafe { SetCurrentProcessExplicitAppUserModelID(PCWSTR(aumid_w.as_ptr())) };
    if !install_shortcut {
        return (app_aumid(), None);
    }
    match ensure_start_menu_shortcut() {
        Ok(path) => (app_aumid(), Some(path)),
        Err(err) => (
            app_aumid(),
            Some(format!("shortcut-error: {err:#}")),
        ),
    }
}

/// Show a toast for the host window. Clicking it posts `WM_APP_NOTIFY_ACTIVATE`.
pub fn show_toast(hwnd: HWND, title: &str, body: &str, silent: bool) -> Result<()> {
    let doc = XmlDocument::new().context("XmlDocument::new")?;
    let xml = HSTRING::from(toast_xml(title, body, silent));
    doc.LoadXml(&xml).context("XmlDocument::LoadXml")?;
    let toast = ToastNotification::CreateToastNotification(&doc)
        .context("ToastNotification::CreateToastNotification")?;

    let hwnd_raw = hwnd.0 as isize;
    let activated = TypedEventHandler::<ToastNotification, windows::core::IInspectable>::new(
        move |_sender, _args| {
            let hwnd = HWND(hwnd_raw as *mut core::ffi::c_void);
            unsafe {
                let _ = PostMessageW(Some(hwnd), WM_APP_NOTIFY_ACTIVATE, WPARAM(0), LPARAM(0));
            }
            Ok(())
        },
    );
    let _ = toast.Activated(&activated);

    let aumid = HSTRING::from(app_aumid());
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&aumid)
        .context("CreateToastNotifierWithId")?;
    let setting = notifier.Setting();
    if let Ok(setting) = setting {
        if setting != NotificationSetting::Enabled {
            return Err(anyhow!(
                "Windows notifications disabled for app (NotificationSetting={})",
                setting.0
            ));
        }
    }
    notifier.Show(&toast).context("ToastNotifier::Show")?;
    // Keep the handler alive until the toast is dismissed; leaking one small
    // handler per toast is bounded and avoids a use-after-free on click.
    std::mem::forget(activated);
    Ok(())
}

pub fn notifier_setting() -> i32 {
    let aumid = HSTRING::from(app_aumid());
    match ToastNotificationManager::CreateToastNotifierWithId(&aumid) {
        Ok(notifier) => notifier
            .Setting()
            .map(|s| s.0)
            .unwrap_or(-1),
        Err(_) => -2,
    }
}

/// Count notifications currently present in the Windows action center history.
pub fn history_count() -> i32 {
    let aumid = HSTRING::from(app_aumid());
    match ToastNotificationManager::History() {
        Ok(history) => match history.GetHistoryWithId(&aumid) {
            Ok(items) => items.Size().map(|n| n as i32).unwrap_or(-1),
            Err(_) => -1,
        },
        Err(_) => -2,
    }
}
