// Blu-ray PGS as ffmpeg's `sup` muxer writes it: segments of `PG`, PTS, DTS,
// type, size. A display set runs from a PCS to an END: with objects it puts
// them on screen, without it clears the screen. Palettes and objects persist
// until redefined, so a window must be decoded in order.
export type Frame = { x: number; y: number; w: number; h: number; rgba: Uint8ClampedArray<ArrayBuffer> };
export type Bitmap = { screen: { w: number; h: number }; frames: Frame[] };
export type BitmapCue = { start: number; end: number; bitmap: Bitmap };

export const PGS = "hdmv_pgs_subtitle";

const PDS = 0x14;
const ODS = 0x15;
const PCS = 0x16;
const END = 0x80;
// A cue still on screen when the window ends gets its end from the next
// window's clear, which this window never sees.
const OPEN_END = 8;

const u16 = (b: Uint8Array, o: number) => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32 = (b: Uint8Array, o: number) => u16(b, o) * 65536 + u16(b, o + 2);

// BT.709 limited range, what Blu-ray authors against.
const rgba = (y: number, cr: number, cb: number, a: number): [number, number, number, number] => {
  const l = ((y - 16) * 255) / 219;
  const pr = ((cr - 128) * 255) / 224;
  const pb = ((cb - 128) * 255) / 224;
  return [l + 1.5748 * pr, l - 0.1873 * pb - 0.4681 * pr, l + 1.8556 * pb, a];
};

// Runs: a non-zero byte is one pixel of that colour; zero introduces a run
// whose second byte says how long (6 or 14 bits) and whether a colour follows
// (else transparent). Zero-zero ends the line.
const decode = (rle: Uint8Array, w: number, h: number, palette: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> => {
  const out = new Uint8ClampedArray(w * h * 4);
  let i = 0;
  let x = 0;
  let y = 0;
  while (i < rle.length && y < h) {
    const b = rle[i++] ?? 0;
    let color = b;
    let len = 1;
    if (b === 0) {
      const f = rle[i++] ?? 0;
      if (f === 0) {
        x = 0;
        y++;
        continue;
      }
      const long = (f & 0x40) !== 0;
      const coloured = (f & 0x80) !== 0;
      len = long ? ((f & 0x3f) << 8) | (rle[i] ?? 0) : f & 0x3f;
      color = coloured ? (rle[i + (long ? 1 : 0)] ?? 0) : 0;
      i += (long ? 1 : 0) + (coloured ? 1 : 0);
    }
    for (let k = 0; k < len && x < w; k++, x++) out.set(palette.subarray(color * 4, color * 4 + 4), (y * w + x) * 4);
  }
  return out;
};

export const parseSup = (bytes: Uint8Array): BitmapCue[] => {
  const palettes = new Map<number, Uint8ClampedArray>();
  const objects = new Map<number, { w: number; h: number; rle: Uint8Array[] }>();
  const cues: BitmapCue[] = [];
  let set:
    | { start: number; screen: Bitmap["screen"]; palette: number; objs: { id: number; x: number; y: number }[] }
    | undefined;
  let open: BitmapCue | undefined;
  let i = 0;
  while (i + 13 <= bytes.length && bytes[i] === 0x50 && bytes[i + 1] === 0x47) {
    const pts = u32(bytes, i + 2) / 90000;
    const type = bytes[i + 10];
    const size = u16(bytes, i + 11);
    const s = bytes.subarray(i + 13, i + 13 + size);
    i += 13 + size;
    if (type === PCS) {
      if (open) open.end = pts;
      open = undefined;
      const objs = [];
      let o = 11;
      for (let n = s[10] ?? 0; n > 0; n--) {
        objs.push({ id: u16(s, o), x: u16(s, o + 4), y: u16(s, o + 6) });
        o += (s[o + 3] ?? 0) & 0x80 ? 16 : 8;
      }
      set = { start: pts, screen: { w: u16(s, 0), h: u16(s, 2) }, palette: s[9] ?? 0, objs };
    } else if (type === PDS) {
      const palette = palettes.get(s[0] ?? 0) ?? new Uint8ClampedArray(256 * 4);
      palettes.set(s[0] ?? 0, palette);
      for (let o = 2; o + 5 <= s.length; o += 5)
        palette.set(rgba(s[o + 1] ?? 0, s[o + 2] ?? 0, s[o + 3] ?? 0, s[o + 4] ?? 0), (s[o] ?? 0) * 4);
    } else if (type === ODS) {
      const id = u16(s, 0);
      if ((s[3] ?? 0) & 0x80) objects.set(id, { w: u16(s, 7), h: u16(s, 9), rle: [s.subarray(11)] });
      else objects.get(id)?.rle.push(s.subarray(4));
    } else if (type === END && set && set.objs.length > 0) {
      const palette = palettes.get(set.palette) ?? new Uint8ClampedArray(256 * 4);
      const frames = set.objs.flatMap(({ id, x, y }) => {
        const obj = objects.get(id);
        if (!obj) return [];
        const rle = obj.rle.length === 1 ? (obj.rle[0] ?? new Uint8Array()) : concat(obj.rle);
        return [{ x, y, w: obj.w, h: obj.h, rgba: decode(rle, obj.w, obj.h, palette) }];
      });
      open = { start: set.start, end: set.start + OPEN_END, bitmap: { screen: set.screen, frames } };
      cues.push(open);
      set = undefined;
    }
  }
  return cues;
};

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
  return out;
};
