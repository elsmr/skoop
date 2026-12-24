//! Linux video surface: libmpv's OpenGL render API drawing into a GtkGLArea
//! that a GtkOverlay keeps under the webview (the Stremio linux-shell and
//! Cathode approach). The webview is transparent (tauri.conf `transparent`),
//! so the video shows wherever the page is. SDR only: mpv tone-maps HDR.

use crate::mpv::Handle;
use crate::mpv::render::{
    BLOCK_FOR_TARGET_TIME, FLIP_Y, GL_DRAW_FRAMEBUFFER_BINDING, OPENGL_FBO, OpenGlFbo,
    OpenGlInitParams, RenderContext, RenderParam, UPDATE_FRAME, mpv_render_context_render,
    mpv_render_context_set_update_callback, mpv_render_context_update,
};
use gtk::glib;
use gtk::prelude::*;
use std::cell::{Cell, RefCell};
use std::ffi::{c_char, c_int, c_void};
use std::ptr::null_mut;
use std::rc::Rc;

type GetProcAddress = unsafe extern "C" fn(*const c_char) -> *mut c_void;
type GetIntegerv = unsafe extern "C" fn(u32, *mut c_int);

// GTK3 draws with GLX on X11 and EGL on Wayland, and mpv's GL functions must
// come from the same. Resolved through the platform rather than libepoxy,
// whose builds may export only `epoxy_`-prefixed pointers.
fn gl_loader(context: &gtk::gdk::GLContext) -> Result<GetProcAddress, String> {
    let (lib, symbol) = if context.type_().name().contains("X11") {
        (c"libGL.so.1", c"glXGetProcAddressARB")
    } else {
        (c"libEGL.so.1", c"eglGetProcAddress")
    };
    // SAFETY: GTK has already loaded this library; the handle is never closed.
    let found = unsafe {
        let handle = libc::dlopen(lib.as_ptr(), libc::RTLD_NOW);
        if handle.is_null() {
            null_mut()
        } else {
            libc::dlsym(handle, symbol.as_ptr())
        }
    };
    if found.is_null() {
        return Err(format!("{symbol:?} not found in {lib:?}"));
    }
    // SAFETY: both symbols have this signature.
    Ok(unsafe { std::mem::transmute::<*mut c_void, GetProcAddress>(found) })
}

extern "C" fn get_proc_address(loader: *mut c_void, name: *const c_char) -> *mut c_void {
    // SAFETY: `loader` is the GetProcAddress passed as the init params' ctx.
    unsafe { std::mem::transmute::<*mut c_void, GetProcAddress>(loader)(name) }
}

thread_local! {
    // The window's video area; GTK widgets stay on the main thread.
    static AREA: RefCell<Option<gtk::GLArea>> = const { RefCell::new(None) };
}

// mpv's thread says "a frame may be ready"; the GL context lives on the main
// thread, so the redraw is queued there.
extern "C" fn on_update(render: *mut c_void) {
    let render = render as usize;
    glib::MainContext::default().invoke(move || {
        // SAFETY: the render context lives for the process.
        let flags = unsafe { mpv_render_context_update(render as *mut RenderContext) };
        if flags & UPDATE_FRAME != 0 {
            AREA.with(|a| a.borrow().as_ref().map(|a| a.queue_render()));
        }
    });
}

// Moves the webview into a GtkOverlay above a GtkGLArea, in the place tao's
// vbox had it (below the menu bar). tauri-runtime-wry ≥ 2.14 resolves the
// window through toplevel(), so the extra ancestor is safe (tauri#15701).
pub fn attach(window: &tauri::WebviewWindow, mpv: *mut Handle) -> Result<(), String> {
    let vbox = window.default_vbox().map_err(|e| e.to_string())?;
    // muda puts the menu bar first; wry packs the webview after it.
    let webview = vbox
        .children()
        .into_iter()
        .last()
        .ok_or("window has no webview")?;
    let area = gtk::GLArea::new();
    area.set_has_alpha(false);
    // Render only for new frames and resizes, not every time the page above repaints.
    area.set_auto_render(false);
    area.connect_size_allocate(|area, _| area.queue_render());

    let render = Rc::new(Cell::new(null_mut::<RenderContext>()));
    let get_integerv = Rc::new(Cell::new(None::<GetIntegerv>));
    {
        let (render, get_integerv) = (render.clone(), get_integerv.clone());
        area.connect_realize(move |area| {
            area.make_current();
            let created = match (area.error(), area.context()) {
                (Some(e), _) => Err(e.to_string()),
                (None, None) => Err("GtkGLArea has no context".into()),
                (None, Some(context)) => gl_loader(&context).and_then(|loader| {
                    // SAFETY: make_current above.
                    let ctx = unsafe {
                        crate::mpv::render::create(
                            mpv,
                            OpenGlInitParams {
                                get_proc_address,
                                ctx: loader as *mut c_void,
                            },
                        )?
                    };
                    let query = get_proc_address(loader as *mut c_void, c"glGetIntegerv".as_ptr());
                    // SAFETY: glGetIntegerv has this signature.
                    get_integerv.set((!query.is_null()).then(|| unsafe {
                        std::mem::transmute::<*mut c_void, GetIntegerv>(query)
                    }));
                    Ok(ctx)
                }),
            };
            match created {
                Ok(ctx) => {
                    render.set(ctx);
                    // SAFETY: the render context lives for the process.
                    unsafe { mpv_render_context_set_update_callback(ctx, on_update, ctx.cast()) };
                }
                Err(e) => eprintln!("video: {e}"),
            }
        });
    }
    area.connect_render(move |area, _| {
        let ctx = render.get();
        if ctx.is_null() {
            return glib::Propagation::Proceed;
        }
        // GtkGLArea renders into its own framebuffer, bound before this signal.
        let mut fbo = 0;
        if let Some(get) = get_integerv.get() {
            // SAFETY: the area's context is current during `render`.
            unsafe { get(GL_DRAW_FRAMEBUFFER_BINDING, &mut fbo) };
        }
        let scale = area.scale_factor();
        let mut target = OpenGlFbo {
            fbo,
            w: area.allocated_width() * scale,
            h: area.allocated_height() * scale,
            internal_format: 0,
        };
        let mut flip: c_int = 1;
        // On the main thread: never wait for the frame's display time here.
        let mut block: c_int = 0;
        let mut params = [
            RenderParam {
                kind: OPENGL_FBO,
                data: (&raw mut target).cast(),
            },
            RenderParam {
                kind: FLIP_Y,
                data: (&raw mut flip).cast(),
            },
            RenderParam {
                kind: BLOCK_FOR_TARGET_TIME,
                data: (&raw mut block).cast(),
            },
            RenderParam {
                kind: 0,
                data: null_mut(),
            },
        ];
        // SAFETY: params outlive the call; the area's context is current.
        unsafe { mpv_render_context_render(ctx, params.as_mut_ptr()) };
        glib::Propagation::Stop
    });

    vbox.remove(&webview);
    let overlay = gtk::Overlay::new();
    overlay.add(&area);
    overlay.add_overlay(&webview);
    vbox.pack_start(&overlay, true, true, 0);
    overlay.show_all();
    AREA.with(|a| *a.borrow_mut() = Some(area));
    Ok(())
}
