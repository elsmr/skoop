//! The app's entries in the window's own menu (Alt+Space, or a right click on
//! the title bar). An older server's page has no ⋯ button to find them under.

use tauri::AppHandle;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, GetSystemMenu, MF_SEPARATOR, MF_STRING, WM_SYSCOMMAND,
};

// Below 0xF000, where Windows' own commands start, with the low four bits
// clear, which it uses itself.
const ENTRIES: [(usize, &str, &str); 4] = [
    (0x10, "settings", "Settings…\tCtrl+,"),
    (0x20, "switch", "Switch Server…\tCtrl+Shift+S"),
    (0x30, "logs", "Open Logs"),
    (0x40, "licences", "Open Source Licences"),
];

unsafe extern "system" fn on_message(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _: usize,
    app: usize,
) -> LRESULT {
    let entry = ENTRIES
        .iter()
        .find(|(command, ..)| message == WM_SYSCOMMAND && *command == wparam & 0xFFF0);
    match entry {
        Some((_, id, _)) => {
            // SAFETY: attach leaked it for the life of the process.
            crate::on_menu(unsafe { &*(app as *const AppHandle) }, id);
            0
        }
        // SAFETY: the arguments this was called with.
        None => unsafe { DefSubclassProc(window, message, wparam, lparam) },
    }
}

// Main thread only.
pub fn attach(window: &tauri::WebviewWindow, app: &AppHandle) -> Result<(), String> {
    let hwnd: HWND = window.hwnd().map_err(|e| e.to_string())?.0;
    let app = Box::into_raw(Box::new(app.clone())) as usize;
    // SAFETY: a live window, and NUL-terminated labels Windows copies.
    unsafe {
        let menu = GetSystemMenu(hwnd, 0);
        AppendMenuW(menu, MF_SEPARATOR, 0, std::ptr::null());
        for (command, _, label) in ENTRIES {
            let label: Vec<u16> = label.encode_utf16().chain([0]).collect();
            AppendMenuW(menu, MF_STRING, command, label.as_ptr());
        }
        SetWindowSubclass(hwnd, Some(on_message), 1, app);
    }
    Ok(())
}
