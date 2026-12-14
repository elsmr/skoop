import { attempt, errAsync, fail, okAsync, type RA } from "@skoop/std/result";
import type { CuePoint } from "./matroska";

const SCOPE = "mp4";
// A moov bigger than this is not one we want to hold in memory.
const MAX_MOOV = 64 * 1024 * 1024;
// About 14 hours at 60 fps. A fixed-size stsz lists no sizes, so nothing
// but its 32 bits bounds its sample count, and every sample costs memory.
const MAX_SAMPLES = 3_000_000;

type Read = (pos: number, len: number) => RA<Uint8Array>;
type Box = { type: string; body: number; end: number };

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(...b.subarray(o, o + 4));
const u64 = (d: DataView, o: number) => Number(d.getBigUint64(o));

export const isMp4 = (head: Uint8Array) => head.length >= 8 && fourcc(head, 4) === "ftyp";

// A box header at `o`: 32-bit size, or 1 and a 64-bit size after the type,
// or 0 for "to the end of the file", which only the last box may say.
const header = (b: Uint8Array, o: number): { type: string; size: number; head: number } | undefined => {
  if (o + 8 > b.length) return undefined;
  const d = view(b);
  const size = d.getUint32(o);
  const type = fourcc(b, o + 4);
  if (size === 1) return o + 16 > b.length ? undefined : { type, size: u64(d, o + 8), head: 16 };
  return { type, size, head: 8 };
};

const boxes = (b: Uint8Array, from: number, to: number): Box[] => {
  const out: Box[] = [];
  for (let o = from; o < to;) {
    const h = header(b, o);
    if (!h || h.size < h.head || o + h.size > to) break;
    out.push({ type: h.type, body: o + h.head, end: o + h.size });
    o += h.size;
  }
  return out;
};
const find = (b: Uint8Array, within: Box, ...path: string[]): Box | undefined =>
  path.reduce<Box | undefined>((box, type) => box && boxes(b, box.body, box.end).find((c) => c.type === type), within);

// The moov wherever it sits, walking the top-level boxes one header at a
// time; one at the end is read without anything in between.
const moov = (read: Read, label: string, at = 0): RA<Uint8Array> =>
  read(at, 16).andThen((h) => {
    const box = header(h, 0);
    if (!box) return errAsync(fail(SCOPE, `${label}: no moov`));
    if (box.size === 0 || box.size < box.head) return errAsync(fail(SCOPE, `${label}: no moov before ${box.type}`));
    if (box.type !== "moov") return moov(read, label, at + box.size);
    if (box.size > MAX_MOOV) return errAsync(fail(SCOPE, `${label}: moov is ${box.size} bytes`));
    return read(at, box.size);
  });

// The video track's sync samples from its sample tables: presentation time
// as the demuxer reports it (composition offset added, the edit list's start
// taken off) and the byte the sample starts at. Anything unexpected is a
// failure, never a guess, as for Matroska Cues.
const syncPoints = (b: Uint8Array): CuePoint[] | string => {
  const d = view(b);
  const root = { type: "moov", body: header(b, 0)?.head ?? 8, end: b.length };
  const mvhd = find(b, root, "mvhd");
  const trak = boxes(b, root.body, root.end)
    .filter((t) => t.type === "trak")
    .find((t) => {
      const hdlr = find(b, t, "mdia", "hdlr");
      return hdlr !== undefined && fourcc(b, hdlr.body + 8) === "vide";
    });
  if (!trak || !mvhd) return "no video track";
  const mdhd = find(b, trak, "mdia", "mdhd");
  const stbl = find(b, trak, "mdia", "minf", "stbl");
  if (!mdhd || !stbl) return "no sample tables";
  const timescaleAt = (box: Box) => d.getUint32(box.body + (b[box.body] === 1 ? 20 : 12));
  const scale = timescaleAt(mdhd);
  const movieScale = timescaleAt(mvhd);
  const table = (type: string) => find(b, stbl, type);
  // A table's entry count, no more than its box holds; `first` is where its entries start.
  const entries = (box: Box | undefined, first: number, width: number) =>
    box ? Math.min(d.getUint32(box.body + first - 4), Math.floor((box.end - box.body - first) / width)) : 0;

  const stts = table("stts");
  const stsz = table("stsz");
  const stsc = table("stsc");
  const stco = table("stco") ?? table("co64");
  if (!stts || !stsz || !stsc || !stco) return "missing sample tables";
  const fixed = d.getUint32(stsz.body + 4);
  const count = d.getUint32(stsz.body + 8);
  if (fixed === 0 && entries(stsz, 12, 4) < count) return "short stsz";
  if (count > MAX_SAMPLES) return `${count} samples`;

  const dts = new Float64Array(count);
  for (let e = 0, n = 0, t = 0; e < entries(stts, 8, 8); e++) {
    const run = d.getUint32(stts.body + 8 + e * 8);
    const delta = d.getUint32(stts.body + 12 + e * 8);
    for (let i = 0; i < run && n < count; i++, n++, t += delta) dts[n] = t;
  }
  const ctts = table("ctts");
  const composition = new Float64Array(count);
  if (ctts) {
    const signed = b[ctts.body] === 1;
    for (let e = 0, n = 0; e < entries(ctts, 8, 8); e++) {
      const run = d.getUint32(ctts.body + 8 + e * 8);
      const offset = signed ? d.getInt32(ctts.body + 12 + e * 8) : d.getUint32(ctts.body + 12 + e * 8);
      for (let i = 0; i < run && n < count; i++, n++) composition[n] = offset;
    }
  }

  const wide = stco.type === "co64";
  const chunks = entries(stco, 8, wide ? 8 : 4);
  const chunkAt = (c: number) => (wide ? u64(d, stco.body + 8 + c * 8) : d.getUint32(stco.body + 8 + c * 4));
  const position = new Float64Array(count);
  const runs = entries(stsc, 8, 12);
  for (let r = 0, n = 0; r < runs; r++) {
    const first = d.getUint32(stsc.body + 8 + r * 12) - 1;
    const next = r + 1 < runs ? d.getUint32(stsc.body + 8 + (r + 1) * 12) - 1 : chunks;
    const per = d.getUint32(stsc.body + 12 + r * 12);
    for (let c = first; c < next && c < chunks; c++)
      for (let i = 0, at = chunkAt(c); i < per && n < count; i++, n++) {
        position[n] = at;
        at += fixed || d.getUint32(stsz.body + 12 + n * 4);
      }
  }

  // An empty edit delays the track (in the movie's timescale); the first
  // edit with media says where in the track presentation starts.
  const elst = find(b, trak, "edts", "elst");
  const edits = elst
    ? Array.from({ length: entries(elst, 8, b[elst.body] === 1 ? 20 : 12) }, (_, e) =>
        b[elst.body] === 1
          ? { duration: u64(d, elst.body + 8 + e * 20), start: Number(d.getBigInt64(elst.body + 16 + e * 20)) }
          : { duration: d.getUint32(elst.body + 8 + e * 12), start: d.getInt32(elst.body + 12 + e * 12) },
      )
    : [];
  const delay = edits[0]?.start === -1 ? (edits[0].duration / movieScale) * scale : 0;
  const start = edits.find((e) => e.start >= 0)?.start ?? 0;

  const stss = table("stss");
  const sync = stss
    ? Array.from({ length: entries(stss, 8, 4) }, (_, i) => d.getUint32(stss.body + 8 + i * 4) - 1)
    : Array.from({ length: count }, (_, i) => i);
  const points = sync
    .filter((n) => n >= 0 && n < count)
    .map((n) => ({
      time: ((dts[n] ?? 0) + (composition[n] ?? 0) - start + delay) / scale,
      position: position[n] ?? 0,
    }));
  return points.length && scale > 0 ? points.toSorted((x, y) => x.time - y.time) : "no sync samples";
};

// Where an MP4's own sample tables say its video keyframes are: the moov is
// read through `read`, from the head or the tail, nothing else.
export const mp4Points = (read: Read, label: string): RA<CuePoint[]> =>
  moov(read, label).andThen((b) =>
    // A table pointing past its box throws from DataView: a media file is untrusted input.
    attempt(SCOPE, () => syncPoints(b)).asyncAndThen((points) =>
      typeof points === "string" ? errAsync(fail(SCOPE, `${label}: ${points}`)) : okAsync(points),
    ),
  );
