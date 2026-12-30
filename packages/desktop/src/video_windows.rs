//! Windows video surface: mpv's own VO (gpu-next on d3d11) in a child window
//! at the bottom of the main window, under WebView2's, which is transparent
//! wherever the page is. mpv creates its window inside ours and follows our
//! size, so we only keep ours matched to the client area.

use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::Graphics::Dwm::{DWM_BB_ENABLE, DWM_BLURBEHIND, DwmEnableBlurBehindWindow};
use windows_sys::Win32::Graphics::Gdi::{BLACK_BRUSH, GetStockObject};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, HWND_BOTTOM, RegisterClassW, SWP_NOACTIVATE, SetWindowPos,
    WNDCLASSW, WS_CHILD, WS_CLIPCHILDREN, WS_VISIBLE,
};

// Returns the child window's handle, for mpv's `wid`. Main thread only.
pub fn attach(window: &tauri::WebviewWindow) -> Result<isize, String> {
    let parent: HWND = window.hwnd().map_err(|e| e.to_string())?.0;
    // "transparent" in tauri.conf.json is for the webview, but tao gives the
    // whole window per-pixel alpha as well. GDI paints with alpha 0, so black
    // would then be the desktop showing through wherever mpv has no picture.
    let opaque = DWM_BLURBEHIND {
        dwFlags: DWM_BB_ENABLE,
        ..Default::default()
    };
    // SAFETY: a live window and a struct that outlives the call.
    let code = unsafe { DwmEnableBlurBehindWindow(parent, &opaque) };
    if code < 0 {
        eprintln!("opaque window: {code:#x}");
    }
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let class: Vec<u16> = "SkoopVideo\0".encode_utf16().collect();
    // SAFETY: plain Win32 calls with a live parent and a NUL-terminated class
    // name that outlives them.
    let child = unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(DefWindowProcW),
            hInstance: instance,
            lpszClassName: class.as_ptr(),
            // What shows before mpv opens its window, and after it closes it.
            hbrBackground: GetStockObject(BLACK_BRUSH),
            ..Default::default()
        });
        CreateWindowExW(
            0,
            class.as_ptr(),
            std::ptr::null(),
            WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN,
            0,
            0,
            size.width as i32,
            size.height as i32,
            parent,
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        )
    };
    if child.is_null() {
        return Err("could not create the video window".into());
    }
    // HWND is a pointer, not Send; the handle crosses into the event closure as a number.
    let handle = child as isize;
    let place = move |width: u32, height: u32| {
        // SAFETY: the child lives as long as the main window, whose events call this.
        unsafe {
            SetWindowPos(
                handle as HWND,
                HWND_BOTTOM,
                0,
                0,
                width as i32,
                height as i32,
                SWP_NOACTIVATE,
            )
        };
    };
    // Created after the webview, so it starts on top of it.
    place(size.width, size.height);
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Resized(size) = event {
            place(size.width, size.height);
        }
    });
    Ok(handle)
}
