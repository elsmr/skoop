import { attempt, attemptAsync } from "@skoop/std/result";
import { useEffect } from "react";
import { create } from "zustand";

export type Oklch = { l: number; c: number; h: number };

// The spill sits behind text at a fraction of its strength, on dark ink and on
// paper alike; held to this band it can't drag either theme's text below 4.5:1.
const L_MIN = 0.62;
const L_MAX = 0.8;
const C_MAX = 0.15;
const BINS = 12;

const linear = (v: number) => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};

// sRGB → OKLab (Björn Ottosson's matrices).
const toLab = (r: number, g: number, b: number) => {
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

// The art's most colourful hue, weighted by how much of the picture wears it:
// pixels vote into hue bins by chroma², so a small vivid sign beats a large
// grey sky but not a large coloured one. Near-black and near-white pixels
// don't vote. `rgba` is canvas ImageData, 4 bytes a pixel.
export const pickArtColour = (rgba: ArrayLike<number>): Oklch => {
  const pixels = Array.from({ length: Math.floor(rgba.length / 4) }, (_, i) => {
    const o = i * 4;
    return { ...toLab(rgba[o] ?? 0, rgba[o + 1] ?? 0, rgba[o + 2] ?? 0), alpha: rgba[o + 3] ?? 0 };
  }).filter((p) => p.alpha > 128 && p.L > 0.15 && p.L < 0.97);
  const bins = pixels.reduce(
    (acc, p) => {
      const c = Math.hypot(p.a, p.b);
      const bin = Math.floor((((Math.atan2(p.b, p.a) * 180) / Math.PI + 360) % 360) / (360 / BINS)) % BINS;
      const w = c * c;
      return acc.map((x, i) =>
        i === bin ? { w: x.w + w, a: x.a + p.a * w, b: x.b + p.b * w, L: x.L + p.L * w, c: x.c + c * w } : x,
      );
    },
    Array.from({ length: BINS }, () => ({ w: 0, a: 0, b: 0, L: 0, c: 0 })),
  );
  const best = bins.reduce((x, y) => (y.w > x.w ? y : x));
  const meanL = pixels.length ? pixels.reduce((s, p) => s + p.L, 0) / pixels.length : 0.7;
  if (best.w < 1e-6) return { l: round(clamp(meanL, L_MIN, L_MAX), 3), c: 0, h: 0 };
  const h = ((Math.atan2(best.b, best.a) * 180) / Math.PI + 360) % 360;
  return {
    l: round(clamp(best.L / best.w, L_MIN, L_MAX), 3),
    c: round(clamp(best.c / best.w, 0, C_MAX), 3),
    h: round(h, 1),
  };
};

export const css = ({ l, c, h }: Oklch) => `oklch(${l} ${c} ${h})`; // token-exempt: colour sampled from the art

const SIDE = 24;

// Art is served by the daemon, so the canvas is never tainted; a failed
// load or read leaves the title without a spill, which is how it looks anyway.
const sample = (src: string) =>
  attemptAsync(
    "art",
    (async () => {
      const img = new Image();
      img.decoding = "async";
      img.src = src;
      await img.decode();
      return img;
    })(),
  ).andThen((img) =>
    attempt("art", () => {
      const canvas = document.createElement("canvas");
      canvas.width = SIDE;
      canvas.height = SIDE;
      const g = canvas.getContext("2d", { willReadFrequently: true });
      g?.drawImage(img, 0, 0, SIDE, SIDE);
      return g?.getImageData(0, 0, SIDE, SIDE).data;
    }),
  );

// Keyed by URL; `null` while sampling or after a failure, so each URL is read once.
const useArt = create<Record<string, string | null>>(() => ({}));

export const useArtColour = (src?: string) => {
  const colour = useArt((s) => (src ? s[src] : undefined));
  useEffect(() => {
    if (!src || src in useArt.getState()) return;
    useArt.setState({ [src]: null });
    void sample(src).map((data) => data && useArt.setState({ [src]: css(pickArtColour(data)) }));
  }, [src]);
  return colour ?? undefined;
};
