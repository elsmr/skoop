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

// PGS frames sit on the disc's video plane (usually 1920×1080), which is
// fitted into the canvas the way the picture is, so a cue authored into the
// letterbox bar stays there. The size preference (--subtitle-scale on the
// canvas) scales each frame about its bottom centre; colour and edge are
// baked into the pixels.
export const paint = (canvas: HTMLCanvasElement, active: { bitmap?: Bitmap }[]) => {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  canvas.width = cw * dpr;
  canvas.height = ch * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const size = Number(getComputedStyle(canvas).getPropertyValue("--subtitle-scale")) || 1;
  for (const { bitmap } of active) {
    if (!bitmap) continue;
    const k = Math.min(cw / bitmap.screen.w, ch / bitmap.screen.h);
    const ox = (cw - bitmap.screen.w * k) / 2;
    const oy = (ch - bitmap.screen.h * k) / 2;
    for (const f of bitmap.frames) {
      const w = f.w * k * size;
      const h = f.h * k * size;
      ctx.drawImage(image(f), ox + (f.x + f.w / 2) * k - w / 2, oy + (f.y + f.h) * k - h, w, h);
    }
  }
};
