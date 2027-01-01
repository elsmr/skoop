import { attempt } from "@skoop/std/result";

// Firefox 154 to 163 on a Mac starts HEVC only on an IDR frame. An open-GOP file (x265's default)
// has one at 0 and CRA frames after that, so MediaSource drops every piece of a film resumed
// halfway, and the whole buffer once its start is trimmed. Firefox 164 starts on a CRA again.
// https://bugzilla.mozilla.org/show_bug.cgi?id=2065822
// Delete this file once those versions are gone.
export const idrOnly = (ua = globalThis.navigator?.userAgent ?? "") => {
  const version = Number(/Macintosh.*Firefox\/(\d+)/.exec(ua)?.[1]);
  return version >= 154 && version <= 163;
};

type Bytes = Uint8Array<ArrayBuffer>;
type Box = { type: string; at: number; body: number; end: number };
type Sample = { ticks: number; size: number; flags: number; shift: number };

const CRA = 21;
// Firefox goes by the type alone. This one says IDR, on a layer that every decoder of plain HEVC skips.
const MARK = new Uint8Array([0, 0, 0, 3, (20 << 1) | 1, 0xf9, 0x80]);
// Ends the coded sequence, after which a CRA may start the next one.
const END_OF_SEQUENCE = new Uint8Array([0, 0, 0, 2, 36 << 1, 1]);

const view = (b: Bytes) => new DataView(b.buffer, b.byteOffset, b.byteLength);

const boxes = (b: Bytes, start: number, end: number): Box[] => {
  const dv = view(b);
  const out: Box[] = [];
  for (let at = start; at + 8 <= end; at = out.at(-1)?.end ?? end) {
    // A size that makes no sense ends the list; what it would have held is left as it came.
    const size = Math.max(dv.getUint32(at), 8);
    out.push({ type: String.fromCharCode(...b.subarray(at + 4, at + 8)), at, body: at + 8, end: at + size });
  }
  return out;
};

const join = (parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};

// The type of a sample's picture. NAL lengths are 4 bytes in practically every file, and the remux keeps them.
const picture = (dv: DataView, start: number, end: number) => {
  for (let at = start; at + 4 < end; at += 4 + dv.getUint32(at)) {
    const type = (dv.getUint8(at + 4) >> 1) & 63;
    if (type < 32) return type;
  }
  return undefined;
};

// Each field is there when its bit is set, in this order; absent ones come from `defaults`.
const fields = (dv: DataView, start: number, flags: number, bits: readonly number[], defaults: readonly number[]) =>
  bits.reduce<{ at: number; values: number[] }>(
    ({ at, values }, bit, i) =>
      flags & bit
        ? { at: at + 4, values: [...values, dv.getUint32(at)] }
        : { at, values: [...values, defaults[i] ?? 0] },
    { at: start, values: [] },
  );

const readRun = (dv: DataView, tfhd: Box, trun: Box) => {
  const has = dv.getUint32(tfhd.body) & 0xffffff;
  const skip = tfhd.body + 8 + (has & 0x1 ? 8 : 0) + (has & 0x2 ? 4 : 0);
  const defaults = fields(dv, skip, has, [0x8, 0x10, 0x20], []).values;
  const flags = dv.getUint32(trun.body) & 0xffffff;
  const count = dv.getUint32(trun.body + 4);
  const head = fields(dv, trun.body + 8, flags, [0x1, 0x4], [0, defaults[2] ?? 0]);
  const samples: Sample[] = [];
  for (let i = 0, at = head.at; i < count; i++) {
    const own = i === 0 ? [...defaults.slice(0, 2), head.values[1] ?? 0] : defaults;
    const s = fields(dv, at, flags, [0x100, 0x200, 0x400, 0x800], own);
    const [ticks = 0, size = 0, sampleFlags = 0, shift = 0] = s.values;
    samples.push({ ticks, size, flags: sampleFlags, shift: shift | 0 });
    at = s.at;
  }
  return { offset: head.values[0] ?? 0, samples };
};

const writeRun = (offset: number, samples: readonly Sample[]): Bytes => {
  const out = new Uint8Array(20 + samples.length * 16);
  const dv = view(out);
  const words = [out.length, 0x7472756e, 0x01000f01, samples.length, offset];
  words.forEach((w, i) => dv.setUint32(i * 4, w));
  samples.forEach((s, i) => [s.ticks, s.size, s.flags, s.shift].forEach((w, j) => dv.setInt32(20 + i * 16 + j * 4, w)));
  return out;
};

const OFFSET_FIELD = 8;

// One moof and its mdat. The frames right after a CRA that show before it (RASL) need frames from before it,
// and VideoToolbox fails on them when it starts there. So the CRA comes a second time after
// them, and only that one is marked: playing on loses nothing, and a start passes over the rest.
const fragment = (src: Bytes, moof: Box, mdat: Box): Uint8Array[] => {
  const dv = view(src);
  const whole = [src.subarray(moof.at, mdat.end)];
  const trafs = boxes(src, moof.body, moof.end)
    .filter((b) => b.type === "traf")
    .map((traf) => ({ traf, inside: boxes(src, traf.body, traf.end) }));
  // The remux puts the picture on track 1.
  const video = trafs.find(({ inside }) => inside.some((b) => b.type === "tfhd" && dv.getUint32(b.body + 4) === 1));
  const tfhd = video?.inside.find((b) => b.type === "tfhd");
  const trun = video?.inside.find((b) => b.type === "trun");
  if (!video || !tfhd || !trun) return whole;

  const { offset, samples } = readRun(dv, tfhd, trun);
  const start = moof.at + offset;
  const [cra, ...rest] = samples;
  if (!cra || picture(dv, start, start + cra.size) !== CRA) return whole;
  const leading: Sample[] = [];
  let at = start + cra.size;
  for (const s of rest) {
    const type = picture(dv, at, at + s.size);
    if (type === undefined || type < 6 || type > 9) break;
    leading.push(s);
    at += s.size;
  }

  const last = leading.at(-1);
  const extra = last ? [END_OF_SEQUENCE, MARK, src.subarray(start, start + cra.size)] : [MARK];
  // Its time is taken from the frame before it and lies a tick after the first one's: Firefox tells frames apart by it.
  const until = leading.reduce((n, s) => n + s.ticks, cra.ticks) - 1;
  const marked = { ...cra, size: cra.size + MARK.length };
  const again = last
    ? [
        cra,
        ...leading.slice(0, -1),
        { ...last, ticks: last.ticks - 1 },
        { ...marked, size: marked.size + END_OF_SEQUENCE.length, ticks: 1, shift: cra.shift - until + 1 },
      ]
    : [marked];
  const insert = last ? at : start;
  const added = extra.reduce((n, p) => n + p.length, 0);
  const run = [...again, ...rest.slice(leading.length)];
  const grown = writeRun(0, run).length - (trun.end - trun.at);

  const head = src.slice(moof.at, insert);
  const out = view(head);
  const add = (field: number, n: number) => out.setUint32(field - moof.at, out.getUint32(field - moof.at) + n);
  add(moof.at, grown);
  add(video.traf.at, grown);
  add(mdat.at, added);
  for (const b of trafs.flatMap((t) => t.inside))
    if (b.type === "trun" && b !== trun)
      add(b.body + OFFSET_FIELD, grown + (moof.at + dv.getInt32(b.body + OFFSET_FIELD) >= insert ? added : 0));
  return [
    head.subarray(0, trun.at - moof.at),
    writeRun(offset + grown, run),
    head.subarray(trun.end - moof.at),
    ...extra,
    src.subarray(insert, mdat.end),
  ];
};

// A piece of a film in which every CRA frame is one that those versions start on. Anything else is left as it is.
export const startable = (piece: ArrayBuffer): ArrayBuffer => {
  const src = new Uint8Array(piece);
  return attempt("open-gop", () => {
    const top = boxes(src, 0, src.length);
    return join(
      top.flatMap((b, i) => {
        const next = top[i + 1];
        if (b.type === "moof" && next?.type === "mdat") return fragment(src, b, next);
        return b.type === "mdat" && top[i - 1]?.type === "moof" ? [] : [src.subarray(b.at, b.end)];
      }),
    ).buffer;
  }).unwrapOr(piece);
};
