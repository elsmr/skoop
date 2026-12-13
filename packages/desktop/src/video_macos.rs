#![allow(deprecated)] // OpenGL is deprecated on macOS but is what libmpv's render API speaks.

//! macOS video surface: libmpv's OpenGL render API drawing into a
//! CAOpenGLLayer, hosted by an NSView placed under the webview. Upstream mpv
//! (0.42) ignores `wid` on macOS and opens its own window, so the render API
//! is the only embedding stock libmpv offers here (the approach IINA uses).

use crate::mpv::Handle;
use objc2::rc::Retained;
use objc2::{AnyThread, DefinedClass, MainThreadMarker, define_class, msg_send};
use objc2_app_kit::{NSAutoresizingMaskOptions, NSView, NSWindow, NSWindowOrderingMode};
use objc2_core_foundation::CFTimeInterval;
use objc2_core_graphics::{CGColorSpace, kCGColorSpaceITUR_709, kCGColorSpaceITUR_2100_PQ};
use objc2_core_video::CVTimeStamp;
use objc2_foundation::NSObject;
use objc2_open_gl::{
    CGLChoosePixelFormat, CGLContextObj, CGLCreateContext, CGLPixelFormatAttribute,
    CGLPixelFormatObj, CGLRetainContext, CGLRetainPixelFormat, CGLSetCurrentContext,
};
use objc2_quartz_core::{CALayer, CAOpenGLLayer, CATransaction, kCAContentsFormatRGBA16Float};
use std::cell::Cell;
use std::ffi::{CString, c_char, c_int, c_void};
use std::ptr::{NonNull, null_mut};

#[repr(C)]
struct RenderContext {
    _private: [u8; 0],
}

#[repr(C)]
struct RenderParam {
    kind: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct OpenGlInitParams {
    get_proc_address: extern "C" fn(*mut c_void, *const c_char) -> *mut c_void,
    ctx: *mut c_void,
}

#[repr(C)]
struct OpenGlFbo {
    fbo: c_int,
    w: c_int,
    h: c_int,
    internal_format: c_int,
}

const API_TYPE: c_int = 1;
const OPENGL_INIT_PARAMS: c_int = 2;
const OPENGL_FBO: c_int = 3;
const FLIP_Y: c_int = 4;
const DEPTH: c_int = 5;
const BLOCK_FOR_TARGET_TIME: c_int = 12;
const UPDATE_FRAME: u64 = 1;
const GL_DRAW_FRAMEBUFFER_BINDING: u32 = 0x8CA6;
const GL_VIEWPORT: u32 = 0x0BA2;
const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;

unsafe extern "C" {
    fn mpv_render_context_create(
        res: *mut *mut RenderContext,
        mpv: *mut Handle,
        params: *mut RenderParam,
    ) -> c_int;
    fn mpv_render_context_update(ctx: *mut RenderContext) -> u64;
    fn mpv_render_context_render(ctx: *mut RenderContext, params: *mut RenderParam) -> c_int;
    fn mpv_render_context_report_swap(ctx: *mut RenderContext);
    fn mpv_render_context_set_update_callback(
        ctx: *mut RenderContext,
        callback: extern "C" fn(*mut c_void),
        data: *mut c_void,
    );
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

#[link(name = "OpenGL", kind = "framework")]
unsafe extern "C" {
    fn glGetIntegerv(name: u32, data: *mut c_int);
    fn glFlush();
}

extern "C" fn get_proc_address(_: *mut c_void, name: *const c_char) -> *mut c_void {
    // SAFETY: mpv passes a NUL-terminated GL function name; OpenGL.framework is linked.
    unsafe { dlsym(RTLD_DEFAULT, name) }
}

pub struct Ivars {
    pixel_format: CGLPixelFormatObj,
    context: CGLContextObj,
    render: *mut RenderContext,
    depth: Cell<c_int>,
    // The framebuffer size last drawn; a resize must redraw even without a new frame.
    drawn: Cell<(c_int, c_int)>,
    // display() runs on the render thread for frames and on the main thread for
    // resizes; one at a time.
    display_lock: std::sync::Mutex<()>,
}

define_class!(
    #[unsafe(super(CAOpenGLLayer, CALayer, NSObject))]
    #[name = "SkoopVideoLayer"]
    #[ivars = Ivars]
    pub struct VideoLayer;

    impl VideoLayer {
        #[unsafe(method(display))]
        fn display(&self) {
            let _one = self.ivars().display_lock.lock();
            // SAFETY: plain super call.
            let _: () = unsafe { msg_send![super(self), display] };
        }

        #[unsafe(method(copyCGLPixelFormatForDisplayMask:))]
        fn pixel_format(&self, _mask: u32) -> CGLPixelFormatObj {
            // SAFETY: "copy" hands the caller its own reference.
            unsafe { CGLRetainPixelFormat(self.ivars().pixel_format) }
        }

        #[unsafe(method(copyCGLContextForPixelFormat:))]
        fn context(&self, _pf: CGLPixelFormatObj) -> CGLContextObj {
            // SAFETY: as above; mpv's render context was created on this GL context.
            unsafe { CGLRetainContext(self.ivars().context) }
        }

        #[unsafe(method(canDrawInCGLContext:pixelFormat:forLayerTime:displayTime:))]
        fn can_draw(
            &self,
            _ctx: CGLContextObj,
            _pf: CGLPixelFormatObj,
            _t: CFTimeInterval,
            _ts: *const CVTimeStamp,
        ) -> bool {
            let bounds = self.bounds();
            let scale = self.contentsScale();
            let size = ((bounds.size.width * scale) as c_int, (bounds.size.height * scale) as c_int);
            // SAFETY: the render context lives as long as the layer.
            let frame = unsafe { mpv_render_context_update(self.ivars().render) } & UPDATE_FRAME != 0;
            frame || size != self.ivars().drawn.get()
        }

        #[unsafe(method(drawInCGLContext:pixelFormat:forLayerTime:displayTime:))]
        fn draw(
            &self,
            ctx: CGLContextObj,
            pf: CGLPixelFormatObj,
            t: CFTimeInterval,
            ts: *const CVTimeStamp,
        ) {
            let ivars = self.ivars();
            let (mut fbo, mut viewport) = (0, [0; 4]);
            // SAFETY: CoreAnimation made `ctx` current before calling us.
            unsafe {
                glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &mut fbo);
                glGetIntegerv(GL_VIEWPORT, viewport.as_mut_ptr());
            }
            let mut target = OpenGlFbo { fbo, w: viewport[2], h: viewport[3], internal_format: 0 };
            let mut flip: c_int = 1;
            let mut depth = ivars.depth.get();
            // mpv waits for the frame's display time inside render(); never on the
            // main thread, where it would stall the UI (only resizes draw there).
            let mut block: c_int = objc2::MainThreadMarker::new().is_none().into();
            let mut params = [
                RenderParam { kind: OPENGL_FBO, data: (&raw mut target).cast() },
                RenderParam { kind: FLIP_Y, data: (&raw mut flip).cast() },
                RenderParam { kind: DEPTH, data: (&raw mut depth).cast() },
                RenderParam { kind: BLOCK_FOR_TARGET_TIME, data: (&raw mut block).cast() },
                RenderParam { kind: 0, data: null_mut() },
            ];
            // SAFETY: params outlive the call; the GL context is current.
            unsafe {
                mpv_render_context_render(ivars.render, params.as_mut_ptr());
                glFlush();
            }
            ivars.drawn.set((viewport[2], viewport[3]));
            // SAFETY: super's implementation flushes the drawable.
            let _: () = unsafe {
                msg_send![super(self), drawInCGLContext: ctx, pixelFormat: pf, forLayerTime: t, displayTime: ts]
            };
            // SAFETY: as above.
            unsafe { mpv_render_context_report_swap(ivars.render) };
        }
    }
);

impl VideoLayer {
    // Always float buffers, so switching to EDR for an HDR file needs no new context.
    fn new(mpv: *mut Handle) -> Result<Retained<Self>, String> {
        let mut attrs: Vec<u32> = vec![
            CGLPixelFormatAttribute::CGLPFAOpenGLProfile.0,
            0x3200, // kCGLOGLPVersion_3_2_Core
            CGLPixelFormatAttribute::CGLPFAAccelerated.0,
            CGLPixelFormatAttribute::CGLPFADoubleBuffer.0,
            CGLPixelFormatAttribute::CGLPFASupportsAutomaticGraphicsSwitching.0,
            CGLPixelFormatAttribute::CGLPFAColorSize.0,
            64,
            CGLPixelFormatAttribute::CGLPFAColorFloat.0,
            0,
        ];
        let mut pixel_format: CGLPixelFormatObj = null_mut();
        let mut count = 0;
        let mut context: CGLContextObj = null_mut();
        let mut render: *mut RenderContext = null_mut();
        // SAFETY: a 0-terminated attribute list and valid out pointers; the
        // context is made current only for mpv_render_context_create.
        unsafe {
            CGLChoosePixelFormat(
                NonNull::new_unchecked(attrs.as_mut_ptr().cast()),
                NonNull::from(&mut pixel_format),
                NonNull::from(&mut count),
            );
            if pixel_format.is_null() {
                return Err("no OpenGL pixel format".into());
            }
            CGLCreateContext(pixel_format, null_mut(), NonNull::from(&mut context));
            if context.is_null() {
                return Err("no OpenGL context".into());
            }
            CGLSetCurrentContext(context);
            let api = CString::new("opengl").expect("static");
            let mut init = OpenGlInitParams {
                get_proc_address,
                ctx: null_mut(),
            };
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
            let code = mpv_render_context_create(&mut render, mpv, params.as_mut_ptr());
            CGLSetCurrentContext(null_mut());
            if code < 0 {
                return Err(format!("mpv_render_context_create: {code}"));
            }
        }
        let layer = Self::alloc().set_ivars(Ivars {
            pixel_format,
            context,
            render,
            depth: Cell::new(16),
            drawn: Cell::new((0, 0)),
            display_lock: std::sync::Mutex::new(()),
        });
        let layer: Retained<Self> = unsafe { msg_send![super(layer), init] };
        // Frames are pushed from mpv's update callback (render thread below), as
        // IINA does, rather than CoreAnimation polling on the main thread.
        layer.setAsynchronous(false);
        layer.setNeedsDisplayOnBoundsChange(true);
        // SAFETY: a constant from QuartzCore.
        layer.setContentsFormat(unsafe { kCAContentsFormatRGBA16Float });
        layer.set_hdr(false);
        Ok(layer)
    }

    // HDR: mpv's PQ output goes to an EDR layer as is and the compositor maps
    // it to the display (IINA's approach). SDR: BT.709, colour-managed by macOS.
    fn set_hdr(&self, on: bool) {
        // SAFETY: constants from CoreGraphics.
        let name = unsafe {
            if on {
                kCGColorSpaceITUR_2100_PQ
            } else {
                kCGColorSpaceITUR_709
            }
        };
        self.setWantsExtendedDynamicRangeContent(on);
        self.setColorspace(CGColorSpace::with_name(Some(name)).as_deref());
    }
}

// An NSView hosting the video layer at the bottom of the window's content
// view, under the webview, sized with the window. The transparent webview on
// top shows the video wherever the page is transparent.
pub fn attach(window: &tauri::WebviewWindow, mpv: *mut Handle) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
    let ns_window = window.ns_window().map_err(|e| e.to_string())?;
    // SAFETY: tauri hands out its live NSWindow; we only borrow it here.
    let ns_window: &NSWindow = unsafe { &*ns_window.cast() };
    let content = ns_window
        .contentView()
        .ok_or("window has no content view")?;
    let layer = VideoLayer::new(mpv)?;
    layer.setContentsScale(ns_window.backingScaleFactor());
    let view = NSView::initWithFrame(mtm.alloc(), content.bounds());
    view.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    // Layer-hosting: set the layer before turning it on.
    view.setLayer(Some(&layer));
    view.setWantsLayer(true);
    content.addSubview_positioned_relativeTo(&view, NSWindowOrderingMode::Below, None);
    render_thread(&layer);
    LAYER.with(|l| *l.borrow_mut() = Some(layer));
    Ok(())
}

struct SendLayer(Retained<VideoLayer>);
// SAFETY: CALayer may be displayed from a background thread inside an explicit
// CATransaction; display_lock serialises it with the main thread.
unsafe impl Send for SendLayer {}

extern "C" fn on_update(data: *mut c_void) {
    // SAFETY: `data` is the leaked Sender below, alive for the process.
    let tx = unsafe { &*data.cast::<std::sync::mpsc::Sender<()>>() };
    let _ = tx.send(());
}

// mpv says "a frame may be ready"; a dedicated thread then displays the layer,
// so render(), which waits for the frame's time, never blocks the main thread.
fn render_thread(layer: &Retained<VideoLayer>) {
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let data = Box::into_raw(Box::new(tx)).cast::<c_void>();
    // SAFETY: the render context lives as long as the layer; `data` is never freed.
    unsafe { mpv_render_context_set_update_callback(layer.ivars().render, on_update, data) };
    let layer = SendLayer(layer.clone());
    std::thread::Builder::new()
        .name("mpv-render".into())
        .spawn(move || {
            let layer = layer;
            while rx.recv().is_ok() {
                while rx.try_recv().is_ok() {}
                CATransaction::begin();
                // SAFETY: CALayer -display, through our override.
                let _: () = unsafe { msg_send![&*layer.0, display] };
                CATransaction::commit();
                CATransaction::flush();
            }
        })
        .expect("spawn render thread");
}

thread_local! {
    // The window's video layer; AppKit objects stay on the main thread.
    static LAYER: std::cell::RefCell<Option<Retained<VideoLayer>>> = const { std::cell::RefCell::new(None) };
}

// Main thread only.
pub fn set_hdr(on: bool) {
    LAYER.with(|l| {
        if let Some(layer) = l.borrow().as_ref() {
            layer.set_hdr(on);
        }
    });
}
