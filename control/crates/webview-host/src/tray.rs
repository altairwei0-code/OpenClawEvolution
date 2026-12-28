//! Windows notification-area (tray) icon for the desktop host.
//!
//! The tray shows the current agent avatar (same ICO we push to the taskbar
//! button), restores the window on click, and offers show/quit on right-click.
//! Offscreen / tool windows skip the tray entirely.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, POINT};
use windows::Win32::UI::Shell::{
    Shell_NotifyIconW, NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NIM_MODIFY,
    NOTIFYICONDATAW, NOTIFY_ICON_DATA_FLAGS,
};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, DestroyMenu, GetClassLongPtrW, GetCursorPos, GetWindowLongPtrW,
    IsIconic, PostMessageW, SendMessageW, SetForegroundWindow, ShowWindow, TrackPopupMenu,
    GCLP_HICONSM, GWL_EXSTYLE, HICON, MF_STRING, SW_RESTORE, SW_SHOW, TPM_NONOTIFY,
    TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_LBUTTONDBLCLK, WM_LBUTTONUP, WM_NULL, WM_RBUTTONUP,
    WS_EX_TOOLWINDOW,
};

pub const WM_APP_TRAY: u32 = 0x8000 + 46;
const TRAY_ID: u32 = 1;
const CMD_SHOW: u32 = 0xE001;
const CMD_QUIT: u32 = 0xE002;
const TIP_LIMIT: usize = 127;

static TRAY_ACTIVE: AtomicBool = AtomicBool::new(false);
static TRAY_ICON: AtomicIsize = AtomicIsize::new(0);

pub fn active() -> bool {
    TRAY_ACTIVE.load(Ordering::Relaxed)
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn icon_of(hwnd: HWND) -> isize {
    // WM_GETICON(ICON_SMALL) = 0; fall back to the window-class small icon.
    let from_wm = unsafe { SendMessageW(hwnd, windows::Win32::UI::WindowsAndMessaging::WM_GETICON, Some(windows::Win32::Foundation::WPARAM(0)), Some(LPARAM(0))) }.0;
    if from_wm != 0 {
        return from_wm;
    }
    unsafe { GetClassLongPtrW(hwnd, GCLP_HICONSM) as isize }
}

fn data_struct(hwnd: HWND, icon: isize, flags: NOTIFY_ICON_DATA_FLAGS) -> NOTIFYICONDATAW {
    let mut nid = NOTIFYICONDATAW {
        cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: TRAY_ID,
        uFlags: flags,
        uCallbackMessage: WM_APP_TRAY,
        hIcon: HICON(icon as *mut core::ffi::c_void),
        ..Default::default()
    };
    let tip = wide("OpenClaw Evolution");
    let n = tip.len().min(TIP_LIMIT);
    for i in 0..n {
        nid.szTip[i] = tip[i];
    }
    nid
}

/// Create the tray icon for a real (non-tool) window. Returns true when added.
pub fn init(hwnd: HWND) -> bool {
    let ex = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
    let force = std::env::var("OC_EVOLUTION_TEST_TRAY")
        .map(|v| v.trim() == "1")
        .unwrap_or(false);
    if ex & WS_EX_TOOLWINDOW.0 != 0 && !force {
        return false;
    }
    let icon = icon_of(hwnd);
    if icon == 0 {
        return false;
    }
    let nid = data_struct(hwnd, icon, NIF_ICON | NIF_MESSAGE | NIF_TIP);
    let ok = unsafe { Shell_NotifyIconW(NIM_ADD, &nid) }.as_bool();
    if ok {
        TRAY_ICON.store(icon, Ordering::Relaxed);
        TRAY_ACTIVE.store(true, Ordering::SeqCst);
    }
    ok
}

/// Swap the tray picture to a new HICON (called whenever the window icon changes,
/// i.e. when the overlay reports a different active agent avatar).
pub fn sync_icon(hwnd: HWND, icon: isize) {
    if !TRAY_ACTIVE.load(Ordering::Relaxed) || icon == 0 {
        return;
    }
    let nid = data_struct(hwnd, icon, NIF_ICON | NIF_TIP);
    if unsafe { Shell_NotifyIconW(NIM_MODIFY, &nid) }.as_bool() {
        TRAY_ICON.store(icon, Ordering::Relaxed);
    }
}

pub fn remove(hwnd: HWND) {
    if !TRAY_ACTIVE.swap(false, Ordering::SeqCst) {
        return;
    }
    let nid = data_struct(hwnd, 0, NOTIFY_ICON_DATA_FLAGS(0));
    let _ = unsafe { Shell_NotifyIconW(NIM_DELETE, &nid) };
    TRAY_ICON.store(0, Ordering::Relaxed);
}

fn show_window(hwnd: HWND) {
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        let _ = SetForegroundWindow(hwnd);
    }
}

fn popup_menu(hwnd: HWND) {
    let Ok(menu) = (unsafe { CreatePopupMenu() }) else {
        return;
    };
    let show = wide("显示主窗口 / Show window");
    let quit = wide("退出 OpenClaw Evolution / Quit");
    unsafe {
        let _ = AppendMenuW(menu, MF_STRING, CMD_SHOW as usize, PCWSTR(show.as_ptr()));
        let _ = AppendMenuW(menu, MF_STRING, CMD_QUIT as usize, PCWSTR(quit.as_ptr()));
        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = SetForegroundWindow(hwnd);
        let picked = TrackPopupMenu(
            menu,
            TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY,
            pt.x,
            pt.y,
            Some(0),
            hwnd,
            None,
        );
        let _ = DestroyMenu(menu);
        let _ = PostMessageW(Some(hwnd), WM_NULL, windows::Win32::Foundation::WPARAM(0), LPARAM(0));
        match picked.0 as u32 {
            CMD_SHOW => show_window(hwnd),
            CMD_QUIT => crate::windows_host::request_quit(hwnd),
            _ => {}
        }
    }
}

pub fn handle_message(hwnd: HWND, lparam: LPARAM) {
    let ev = (lparam.0 & 0xFFFF) as u32;
    if ev == WM_LBUTTONUP || ev == WM_LBUTTONDBLCLK {
        show_window(hwnd);
    } else if ev == WM_RBUTTONUP {
        popup_menu(hwnd);
    }
}
