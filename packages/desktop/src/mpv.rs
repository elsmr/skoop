//! The few libmpv client-API calls the player needs. The client API is
//! thread-safe, so one handle is shared by every command handler.

use std::ffi::{CStr, CString, c_char, c_int, c_void};

#[repr(C)]
pub struct Handle {
    _private: [u8; 0],
}

// Windows links libmpv-2.dll (deps.sh) by name, so no import library is needed;
// elsewhere build.rs links libmpv.
#[cfg_attr(windows, link(name = "libmpv-2", kind = "raw-dylib"))]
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
    fn mpv_observe_property(ctx: *mut Handle, id: u64, name: *const c_char, format: c_int)
    -> c_int;
    fn mpv_wait_event(ctx: *mut Handle, timeout: f64) -> *mut RawEvent;
}

#[repr(C)]
struct RawEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct RawProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct RawEndFile {
    reason: c_int,
    error: c_int,
}

const FORMAT_STRING: c_int = 1;

/// What the player page needs to hear from mpv. Values are mpv's string form
/// of the property ("yes"/"no", "12.345000"); None when it is unavailable.
#[derive(serde::Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Event {
    Property {
        name: String,
        value: Option<String>,
    },
    FileLoaded,
    PlaybackRestart,
    // reason: eof, stop, quit, error, redirect
    EndFile {
        reason: &'static str,
        error: Option<String>,
    },
    Shutdown,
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

// What a server's page may ask of mpv: what packages/web's player uses, and
// nothing else, as mpv's other commands and properties start programs and
// reach files. A page that needs more needs a higher IPC_LEVEL (main.rs).

const SETTABLE: &[&str] = &[
    "pause",
    "volume",
    "mute",
    "sid",
    "sub-delay",
    "sub-speed",
    "sub-visibility",
    // The viewer's subtitle style.
    "sub-align-x",
    "sub-back-color",
    "sub-blur",
    "sub-border-style",
    "sub-color",
    "sub-font-size",
    "sub-margin-x",
    "sub-margin-y",
    "sub-outline-color",
    "sub-outline-size",
    "sub-pos",
    "sub-scale",
    "sub-shadow-offset",
];
const READABLE: &[&str] = &["sub-start"];

pub fn may_set(name: &str) -> Result<(), String> {
    named(SETTABLE, name)
}

pub fn may_get(name: &str) -> Result<(), String> {
    named(READABLE, name)
}

fn named(allowed: &[&str], name: &str) -> Result<(), String> {
    allowed
        .contains(&name)
        .then_some(())
        .ok_or_else(|| format!("mpv property {name:?} is not open to a server's page"))
}

/// `origin` is the connected server's, the only place a page can name files
/// on. mpv follows that server's redirects, as the page itself could.
pub fn may_run(args: &[String], origin: Option<&str>) -> Result<(), String> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let allowed = match args[..] {
        ["stop"] => true,
        ["seek", to, "absolute" | "absolute+exact"] => is_number(to),
        ["loadfile", url, "replace", "-1", options] => {
            is_from(url, origin) && options.split(',').all(is_file_option)
        }
        ["sub-add", url, "cached"] => is_from(url, origin),
        _ => false,
    };
    // Not the arguments: an address carries the viewer's token.
    allowed.then_some(()).ok_or_else(|| {
        let name = args.first().copied().unwrap_or_default();
        format!("mpv command {name:?} is not open to a server's page like this")
    })
}

fn is_number(text: &str) -> bool {
    text.parse::<f64>().is_ok_and(f64::is_finite)
}

// Compared as text, since mpv and a URL parser could read an odd address
// differently. What follows the origin's slash cannot change the host.
fn is_from(url: &str, origin: Option<&str>) -> bool {
    origin.is_some_and(|o| {
        (o.starts_with("http://") || o.starts_with("https://"))
            && url
                .strip_prefix(o)
                .is_some_and(|rest| rest.starts_with('/'))
            && !url.contains(char::is_control)
    })
}

fn is_file_option(option: &str) -> bool {
    match option.split_once('=') {
        Some(("start", at)) => is_number(at),
        Some(("aid", track)) => track.parse::<u32>().is_ok(),
        Some(("pause", paused)) => matches!(paused, "yes" | "no"),
        _ => false,
    }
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
        // mpv's own script answers a file that will not open by starting yt-dlp
        // from the PATH. A libmpv without Lua (deps.sh's) has neither the script
        // nor the option, and refuses it.
        // SAFETY: ctx is live; both strings are static.
        unsafe { mpv_set_option_string(ctx, c"ytdl".as_ptr(), c"no".as_ptr()) };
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

    pub fn observe(&self, name: &str) -> Result<(), String> {
        let n = cstring(name)?;
        // SAFETY: ctx is live; mpv copies the name.
        check(
            unsafe { mpv_observe_property(self.0, 0, n.as_ptr(), FORMAT_STRING) },
            name,
        )
    }

    // Blocks up to `timeout` seconds. mpv allows only one thread to wait.
    pub fn next_event(&self, timeout: f64) -> Option<Event> {
        // SAFETY: mpv owns the returned event until the next wait on this handle.
        let raw = unsafe { &*mpv_wait_event(self.0, timeout) };
        let text = |p: *const c_char| {
            // SAFETY: mpv strings are NUL-terminated and live as long as the event.
            (!p.is_null()).then(|| unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned())
        };
        match raw.event_id {
            1 => Some(Event::Shutdown),
            7 => {
                // SAFETY: END_FILE carries an mpv_event_end_file.
                let end = unsafe { &*raw.data.cast::<RawEndFile>() };
                let reason = match end.reason {
                    0 => "eof",
                    2 => "stop",
                    3 => "quit",
                    4 => "error",
                    _ => "redirect",
                };
                // SAFETY: as in check().
                let error = (end.error < 0).then(|| {
                    unsafe { CStr::from_ptr(mpv_error_string(end.error)) }
                        .to_string_lossy()
                        .into_owned()
                });
                Some(Event::EndFile { reason, error })
            }
            8 => Some(Event::FileLoaded),
            21 => Some(Event::PlaybackRestart),
            22 => {
                // SAFETY: PROPERTY_CHANGE carries an mpv_event_property.
                let prop = unsafe { &*raw.data.cast::<RawProperty>() };
                let value = (prop.format == FORMAT_STRING)
                    // SAFETY: with FORMAT_STRING, data points at a char*.
                    .then(|| text(unsafe { *prop.data.cast::<*const c_char>() }))
                    .flatten();
                Some(Event::Property {
                    name: text(prop.name).unwrap_or_default(),
                    value,
                })
            }
            _ => None,
        }
    }

    // For the render API; Windows hands mpv a window instead.
    #[cfg(not(windows))]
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

/// libmpv's OpenGL render API (render.h, render_gl.h), which the macOS and
/// Linux video surfaces draw with.
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub mod render {
    use super::Handle;
    use std::ffi::{CString, c_char, c_int, c_void};
    use std::ptr::null_mut;

    #[repr(C)]
    pub struct RenderContext {
        _private: [u8; 0],
    }

    #[repr(C)]
    pub struct RenderParam {
        pub kind: c_int,
        pub data: *mut c_void,
    }

    #[repr(C)]
    pub struct OpenGlInitParams {
        pub get_proc_address: extern "C" fn(*mut c_void, *const c_char) -> *mut c_void,
        pub ctx: *mut c_void,
    }

    #[repr(C)]
    pub struct OpenGlFbo {
        pub fbo: c_int,
        pub w: c_int,
        pub h: c_int,
        pub internal_format: c_int,
    }

    const API_TYPE: c_int = 1;
    const OPENGL_INIT_PARAMS: c_int = 2;
    pub const OPENGL_FBO: c_int = 3;
    pub const FLIP_Y: c_int = 4;
    #[cfg(target_os = "macos")]
    pub const DEPTH: c_int = 5;
    pub const BLOCK_FOR_TARGET_TIME: c_int = 12;
    pub const UPDATE_FRAME: u64 = 1;
    pub const GL_DRAW_FRAMEBUFFER_BINDING: u32 = 0x8CA6;

    unsafe extern "C" {
        fn mpv_render_context_create(
            res: *mut *mut RenderContext,
            mpv: *mut Handle,
            params: *mut RenderParam,
        ) -> c_int;
        pub fn mpv_render_context_update(ctx: *mut RenderContext) -> u64;
        pub fn mpv_render_context_render(
            ctx: *mut RenderContext,
            params: *mut RenderParam,
        ) -> c_int;
        #[cfg(target_os = "macos")]
        pub fn mpv_render_context_report_swap(ctx: *mut RenderContext);
        pub fn mpv_render_context_set_update_callback(
            ctx: *mut RenderContext,
            callback: extern "C" fn(*mut c_void),
            data: *mut c_void,
        );
    }

    /// # Safety
    /// The GL context mpv will draw with must be current on this thread.
    pub unsafe fn create(
        mpv: *mut Handle,
        mut init: OpenGlInitParams,
    ) -> Result<*mut RenderContext, String> {
        let api = CString::new("opengl").map_err(|e| e.to_string())?;
        let mut params = [
            RenderParam {
                kind: API_TYPE,
                data: api.as_ptr().cast_mut().cast(),
            },
            RenderParam {
                kind: OPENGL_INIT_PARAMS,
                data: (&raw mut init).cast(),
            },
            RenderParam {
                kind: 0,
                data: null_mut(),
            },
        ];
        let mut render = null_mut();
        // SAFETY: params outlive the call; the caller made the GL context current.
        let code = unsafe { mpv_render_context_create(&mut render, mpv, params.as_mut_ptr()) };
        if code < 0 {
            return Err(format!("mpv_render_context_create: {code}"));
        }
        Ok(render)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: &str = "https://skoop.example";
    const FILE: &str = "https://skoop.example/media/tt1/S01E01/file?access_token=a.b-c";

    fn run(args: &[&str]) -> bool {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        may_run(&args, Some(ORIGIN)).is_ok()
    }

    // As packages/web's useMpv.ts and mpv.ts send them.
    #[test]
    fn what_the_player_sends_gets_through() {
        for options in [
            "start=0,aid=1,pause=no",
            "start=2394.123,aid=12,pause=yes",
            "start=1e-7,aid=1,pause=no",
        ] {
            assert!(
                run(&["loadfile", FILE, "replace", "-1", options]),
                "{options}"
            );
        }
        assert!(run(&["seek", "0", "absolute+exact"]));
        assert!(run(&["seek", "61.25", "absolute"]));
        assert!(run(&[
            "sub-add",
            "https://skoop.example/media/tt1/movie/subs/s0",
            "cached"
        ]));
        assert!(run(&["stop"]));
        for name in [
            "pause",
            "volume",
            "mute",
            "sid",
            "sub-delay",
            "sub-font-size",
        ] {
            assert!(may_set(name).is_ok(), "{name}");
        }
        assert!(may_get("sub-start").is_ok());
    }

    #[test]
    fn other_commands_and_other_forms_of_these_are_refused() {
        for args in [
            &["run", "/usr/bin/touch", "/tmp/x"][..],
            &["subprocess", "calc.exe"],
            &["load-script", "https://skoop.example/x.lua"],
            &["load-config-file", "/tmp/x"],
            &["set", "pause", "yes"],
            &["screenshot-to-file", "/tmp/x"],
            &["no-osd", "stop"],
            &["STOP"],
            &["stop", "run"],
            &["seek", "inf", "absolute"],
            &["seek", "1; run x", "absolute"],
            &["seek", "1", "relative"],
            &["sub-add", FILE],
            &["sub-add", FILE, "cached", "title"],
            &["loadfile", FILE],
            &["loadfile", FILE, "append", "-1", "start=0"],
            &[],
        ] {
            assert!(!run(args), "{args:?}");
        }
    }

    #[test]
    fn options_that_come_with_a_file_are_the_players_three() {
        for options in [
            "",
            "start=0,",
            "start=0,script=/tmp/x.lua",
            "start=0,pause=no,input-ipc-server=/tmp/x",
            "start=%3%0,x",
            "pause=\"yes\"",
            "aid=1:log-file=/tmp/x",
            "start",
        ] {
            assert!(
                !run(&["loadfile", FILE, "replace", "-1", options]),
                "{options}"
            );
        }
    }

    #[test]
    fn files_come_from_the_connected_server_only() {
        let load = |url: &str, origin| {
            let args = ["loadfile", url, "replace", "-1", "start=0"].map(String::from);
            may_run(&args, origin).is_ok()
        };
        for url in [
            "/etc/passwd",
            "C:\\Windows\\win.ini",
            "\\\\evil\\share\\x.mkv",
            "//evil/share/x.mkv",
            "file:///etc/passwd",
            "smb://evil/x",
            "edl://https://skoop.example/x",
            " https://skoop.example/x",
            "http://skoop.example/x",
            "https://skoop.example",
            "https://skoop.example:8443/x",
            "https://skoop.example.evil.example/x",
            "https://skoop.example@evil.example/x",
            "https://skoop.example\\@evil.example/x",
            "https://skoop.example/x\r\nHost: evil.example",
        ] {
            assert!(!load(url, Some(ORIGIN)), "{url}");
        }
        assert!(load(
            "http://[fd00::1]:5700/x",
            Some("http://[fd00::1]:5700")
        ));
        assert!(!load(FILE, None));
        assert!(!load("null/etc/passwd", Some("null")));
    }

    // It answers a file that will not open by starting yt-dlp from the PATH.
    #[test]
    fn mpvs_ytdl_hook_is_off_where_libmpv_has_one() {
        let mpv = Mpv::new(&[("vo", "null")]).unwrap();
        assert_ne!(mpv.get("ytdl").as_deref(), Some("yes"));
    }

    #[test]
    fn properties_that_reach_files_or_programs_are_refused() {
        for name in [
            "log-file",
            "stream-record",
            "input-ipc-server",
            "scripts",
            "sub-file-paths",
            "options/log-file",
            "stream-open-filename",
            "Pause",
            "",
        ] {
            assert!(may_set(name).is_err(), "{name}");
            assert!(may_get(name).is_err(), "{name}");
        }
    }
}
