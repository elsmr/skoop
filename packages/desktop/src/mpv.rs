//! The few libmpv client-API calls the player needs. The client API is
//! thread-safe, so one handle is shared by every command handler.

use std::ffi::{CStr, CString, c_char, c_int, c_void};

#[repr(C)]
pub struct Handle {
    _private: [u8; 0],
}

unsafe extern "C" {
    fn mpv_create() -> *mut Handle;
    fn mpv_initialize(ctx: *mut Handle) -> c_int;
    fn mpv_set_option_string(ctx: *mut Handle, name: *const c_char, data: *const c_char) -> c_int;
    fn mpv_set_property_string(ctx: *mut Handle, name: *const c_char, data: *const c_char)
    -> c_int;
    fn mpv_get_property_string(ctx: *mut Handle, name: *const c_char) -> *mut c_char;
    fn mpv_command(ctx: *mut Handle, args: *mut *const c_char) -> c_int;
    fn mpv_error_string(error: c_int) -> *const c_char;
    fn mpv_free(data: *mut c_void);
    fn mpv_terminate_destroy(ctx: *mut Handle);
}

pub struct Mpv(*mut Handle);

// SAFETY: libmpv's client API may be called from any thread (client.h).
unsafe impl Send for Mpv {}
unsafe impl Sync for Mpv {}

fn cstring(s: &str) -> Result<CString, String> {
    CString::new(s).map_err(|e| e.to_string())
}

fn check(code: c_int, what: &str) -> Result<(), String> {
    if code >= 0 {
        return Ok(());
    }
    // SAFETY: mpv_error_string returns a static string for any code.
    let why = unsafe { CStr::from_ptr(mpv_error_string(code)) };
    Err(format!("{what}: {}", why.to_string_lossy()))
}

impl Mpv {
    // `options` are set before initialization, where some (vo, wid) must be.
    pub fn new(options: &[(&str, &str)]) -> Result<Self, String> {
        // SAFETY: plain constructor; null means out of memory.
        let ctx = unsafe { mpv_create() };
        if ctx.is_null() {
            return Err("mpv_create failed".into());
        }
        let mpv = Mpv(ctx);
        for (name, value) in options {
            let (n, v) = (cstring(name)?, cstring(value)?);
            // SAFETY: ctx is live; both strings outlive the call.
            check(
                unsafe { mpv_set_option_string(ctx, n.as_ptr(), v.as_ptr()) },
                name,
            )?;
        }
        // SAFETY: ctx is live and not yet initialized.
        check(unsafe { mpv_initialize(ctx) }, "mpv_initialize")?;
        Ok(mpv)
    }

    pub fn command(&self, args: &[String]) -> Result<(), String> {
        let owned = args
            .iter()
            .map(|a| cstring(a))
            .collect::<Result<Vec<_>, _>>()?;
        let mut ptrs: Vec<*const c_char> = owned.iter().map(|c| c.as_ptr()).collect();
        ptrs.push(std::ptr::null());
        // SAFETY: a null-terminated array of strings that outlive the call.
        check(
            unsafe { mpv_command(self.0, ptrs.as_mut_ptr()) },
            &args.join(" "),
        )
    }

    pub fn set(&self, name: &str, value: &str) -> Result<(), String> {
        let (n, v) = (cstring(name)?, cstring(value)?);
        // SAFETY: as above.
        check(
            unsafe { mpv_set_property_string(self.0, n.as_ptr(), v.as_ptr()) },
            name,
        )
    }

    pub fn handle(&self) -> *mut Handle {
        self.0
    }

    pub fn get(&self, name: &str) -> Option<String> {
        let n = cstring(name).ok()?;
        // SAFETY: returns an mpv-owned string we must free, or null.
        let raw = unsafe { mpv_get_property_string(self.0, n.as_ptr()) };
        if raw.is_null() {
            return None;
        }
        // SAFETY: non-null, NUL-terminated, freed exactly once below.
        let value = unsafe { CStr::from_ptr(raw) }
            .to_string_lossy()
            .into_owned();
        unsafe { mpv_free(raw.cast()) };
        Some(value)
    }
}

impl Drop for Mpv {
    fn drop(&mut self) {
        // SAFETY: the handle is not used after this.
        unsafe { mpv_terminate_destroy(self.0) };
    }
}
