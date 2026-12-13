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
use objc2_core_graphics::{CGColorSpace, kCGColorSpaceITUR_2100_PQ};
use objc2_core_video::CVTimeStamp;
use objc2_foundation::NSObject;
use objc2_open_gl::{
    CGLChoosePixelFormat, CGLContextObj, CGLCreateContext, CGLPixelFormatAttribute,
    CGLPixelFormatObj, CGLRetainContext, CGLRetainPixelFormat, CGLSetCurrentContext,
};
use objc2_quartz_core::{CALayer, CAOpenGLLayer, kCAContentsFormatRGBA16Float};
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
}

define_class!(
    #[unsafe(super(CAOpenGLLayer, CALayer, NSObject))]
    #[name = "SkoopVideoLayer"]
    #[ivars = Ivars]
    pub struct VideoLayer;

    impl VideoLayer {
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
            let mut params = [
                RenderParam { kind: OPENGL_FBO, data: (&raw mut target).cast() },
                RenderParam { kind: FLIP_Y, data: (&raw mut flip).cast() },
                RenderParam { kind: DEPTH, data: (&raw mut depth).cast() },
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
    // Float buffers so EDR values above 1.0 survive to the compositor.
    fn new(mpv: *mut Handle, hdr: bool) -> Result<Retained<Self>, String> {
        let depth = if hdr { 16 } else { 8 };
        let mut attrs: Vec<u32> = vec![
            CGLPixelFormatAttribute::CGLPFAOpenGLProfile.0,
            0x3200, // kCGLOGLPVersion_3_2_Core
            CGLPixelFormatAttribute::CGLPFAAccelerated.0,
            CGLPixelFormatAttribute::CGLPFADoubleBuffer.0,
            CGLPixelFormatAttribute::CGLPFASupportsAutomaticGraphicsSwitching.0,
        ];
        if hdr {
            attrs.extend([
                CGLPixelFormatAttribute::CGLPFAColorSize.0,
                64,
                CGLPixelFormatAttribute::CGLPFAColorFloat.0,
            ]);
        }
        attrs.push(0);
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
            depth: Cell::new(depth),
            drawn: Cell::new((0, 0)),
        });
        let layer: Retained<Self> = unsafe { msg_send![super(layer), init] };
        layer.setAsynchronous(true);
        layer.setNeedsDisplayOnBoundsChange(true);
        if hdr {
            // SAFETY: a constant from QuartzCore.
            layer.setContentsFormat(unsafe { kCAContentsFormatRGBA16Float });
            layer.setWantsExtendedDynamicRangeContent(true);
            // SAFETY: a constant from CoreGraphics.
            let pq = CGColorSpace::with_name(Some(unsafe { kCGColorSpaceITUR_2100_PQ }));
            layer.setColorspace(pq.as_deref());
        }
        Ok(layer)
    }
}

// An NSView hosting the video layer at the bottom of the window's content
// view, under the webview, sized with the window. The transparent webview on
// top shows the video wherever the page is transparent.
pub fn attach(window: &tauri::WebviewWindow, mpv: *mut Handle, hdr: bool) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
    let ns_window = window.ns_window().map_err(|e| e.to_string())?;
    // SAFETY: tauri hands out its live NSWindow; we only borrow it here.
    let ns_window: &NSWindow = unsafe { &*ns_window.cast() };
    let content = ns_window
        .contentView()
        .ok_or("window has no content view")?;
    let layer = VideoLayer::new(mpv, hdr)?;
    layer.setContentsScale(ns_window.backingScaleFactor());
    let view = NSView::initWithFrame(mtm.alloc(), content.bounds());
    view.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    // Layer-hosting: set the layer before turning it on.
    view.setLayer(Some(&layer));
    view.setWantsLayer(true);
    content.addSubview_positioned_relativeTo(&view, NSWindowOrderingMode::Below, None);
    Ok(())
}
