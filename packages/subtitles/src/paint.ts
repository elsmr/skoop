import type { Bitmap, Frame } from "./pgs";

const images = new WeakMap<Frame, OffscreenCanvas>();
const image = (f: Frame) => {
  const hit = images.get(f);
  if (hit) return hit;
  const c = new OffscreenCanvas(f.w, f.h);
  c.getContext("2d")?.putImageData(new ImageData(f.rgba, f.w, f.h), 0, 0);
  images.set(f, c);
  return c;
};

// How far up a frame moves, in pixels of the canvas: as many steps as the
// viewer's height asks for, or clear of what covers the bottom (`floor`),
// whichever is higher, without leaving the top. A line set in the upper half
// of the picture is there to keep clear of something and stays.
export const rise = (
  f: { top: number; bottom: number },
  o: { height: number; floor: number; canvas: number; picture: { top: number; height: number } },
) => {
  if ((f.top + f.bottom) / 2 < o.picture.top + o.picture.height / 2) return 0;
  const wanted = Math.max(o.height * 0.05 * o.picture.height, o.floor - (o.canvas - f.bottom));
  return Math.max(0, Math.min(wanted, f.top));
};

// PGS frames sit on the disc's video plane (usually 1920×1080), which is
// fitted into the canvas the way the picture is, so a cue authored into the
// letterbox bar stays there. The size and height preferences (--subtitle-scale
// and --subtitle-height on the canvas) scale each frame about its bottom centre
// and move it up; colour and edge are baked into the pixels. `floor`: how much
// of the canvas's bottom is covered by controls.
export const paint = (canvas: HTMLCanvasElement, active: { bitmap?: Bitmap }[], floor = 0) => {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  canvas.width = cw * dpr;
  canvas.height = ch * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const css = getComputedStyle(canvas);
  const size = Number(css.getPropertyValue("--subtitle-scale")) || 1;
  const height = Number(css.getPropertyValue("--subtitle-height")) || 0;
  for (const { bitmap } of active) {
    if (!bitmap) continue;
    const k = Math.min(cw / bitmap.screen.w, ch / bitmap.screen.h);
    const ox = (cw - bitmap.screen.w * k) / 2;
    const oy = (ch - bitmap.screen.h * k) / 2;
    const picture = { top: oy, height: bitmap.screen.h * k };
    // The lines of one cue move together.
    const up = Math.max(
      0,
      ...bitmap.frames.map((f) => {
        const bottom = oy + (f.y + f.h) * k;
        return rise({ top: bottom - f.h * k * size, bottom }, { height, floor, canvas: ch, picture });
      }),
    );
    for (const f of bitmap.frames) {
      const w = f.w * k * size;
      const h = f.h * k * size;
      const low = (f.y + f.h / 2) * 2 >= bitmap.screen.h;
      ctx.drawImage(image(f), ox + (f.x + f.w / 2) * k - w / 2, oy + (f.y + f.h) * k - h - (low ? up : 0), w, h);
    }
  }
};
