// Reads ffmpeg's fragmented-MP4 pipe as boxes: `ftyp`+`moov` first (the HLS
// init segment), then one `moof`+`mdat` per GOP, each tagged with the
// presentation time of its first video sample. With `frag_discont` and
// `-copyts` those times are the file's own, so a fragment can be matched to
// the keyframe it starts on.
export type Box =
  | { kind: "init"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "fragment"; pts: number; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "error"; message: string };

const ascii = (b: Uint8Array, o: number) => String.fromCharCode(b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0, b[o + 3] ?? 0);
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

// Header of the box at `o`, or undefined when fewer than 16 bytes are there.
const header = (b: Uint8Array, o: number) => {
  if (b.length < o + 16) return undefined;
  const dv = view(b);
  const size32 = dv.getUint32(o);
  const size = size32 === 1 ? Number(dv.getBigUint64(o + 8)) : size32;
  return { type: ascii(b, o + 4), size, body: o + (size32 === 1 ? 16 : 8) };
};

// Children of a container box, as [type, start, end) triples.
const children = (b: Uint8Array, start: number, end: number) => {
  const out: { type: string; start: number; end: number }[] = [];
  const walk = (o: number) => {
    const h = header(b, o);
    if (!h || o + h.size > end || h.size < 8) return;
    out.push({ type: h.type, start: h.body, end: o + h.size });
    walk(o + h.size);
  };
  walk(start);
  return out;
};
const child = (b: Uint8Array, start: number, end: number, type: string) =>
  children(b, start, end).find((c) => c.type === type);

// The video track's id and timescale, from moov.
const videoTrack = (moov: Uint8Array) => {
  const dv = view(moov);
  return children(moov, 8, moov.length)
    .filter((c) => c.type === "trak")
    .map((trak) => {
      const tkhd = child(moov, trak.start, trak.end, "tkhd");
      const mdia = child(moov, trak.start, trak.end, "mdia");
      const hdlr = mdia && child(moov, mdia.start, mdia.end, "hdlr");
      const mdhd = mdia && child(moov, mdia.start, mdia.end, "mdhd");
      if (!tkhd || !hdlr || !mdhd || ascii(moov, hdlr.start + 8) !== "vide") return undefined;
      const v1 = (o: number) => (moov[o] ?? 0) === 1;
      return {
        id: dv.getUint32(tkhd.start + (v1(tkhd.start) ? 20 : 12)),
        timescale: dv.getUint32(mdhd.start + (v1(mdhd.start) ? 20 : 12)),
      };
    })
    .find((t) => t !== undefined);
};

// Presentation time of the first video sample in a moof: decode time from
// tfdt plus the first sample's composition offset from trun.
const fragmentPts = (moof: Uint8Array, track: { id: number; timescale: number }) => {
  const dv = view(moof);
  const traf = children(moof, 8, moof.length)
    .filter((c) => c.type === "traf")
    .find((t) => {
      const tfhd = child(moof, t.start, t.end, "tfhd");
      return tfhd && dv.getUint32(tfhd.start + 4) === track.id;
    });
  const tfdt = traf && child(moof, traf.start, traf.end, "tfdt");
  const trun = traf && child(moof, traf.start, traf.end, "trun");
  if (!tfdt || !trun) return undefined;
  // Unsigned in the spec; read signed so a timeline ffmpeg let go below zero
  // is caught here rather than played as 2^64.
  const dts = (moof[tfdt.start] ?? 0) === 1 ? Number(dv.getBigInt64(tfdt.start + 4)) : dv.getInt32(tfdt.start + 4);
  const flags = dv.getUint32(trun.start) & 0xffffff;
  const first = trun.start + 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0);
  const cts =
    flags & 0x800
      ? dv.getInt32(first + (flags & 0x100 ? 4 : 0) + (flags & 0x200 ? 4 : 0) + (flags & 0x400 ? 4 : 0))
      : 0;
  return (dts + cts) / track.timescale;
};

const concat = (chunks: Uint8Array[], length: number) => {
  const out = new Uint8Array(length);
  chunks.reduce((o, c) => (out.set(c, o), o + c.length), 0);
  return out;
};

// The first `n` bytes of `chunks`, copied only when they span more than one.
const front = (chunks: Uint8Array[], n: number): Uint8Array => {
  const first = chunks[0];
  if (first && first.length >= n) return first.subarray(0, n);
  const out = new Uint8Array(n);
  chunks.reduce((o, c) => (o < n && out.set(c.subarray(0, n - o), o), o + c.length), 0);
  return out;
};

const dropFront = (chunks: Uint8Array[], n: number): Uint8Array[] =>
  chunks.reduce<{ out: Uint8Array[]; skip: number }>(
    ({ out, skip }, c) =>
      skip >= c.length ? { out, skip: skip - c.length } : { out: [...out, skip ? c.subarray(skip) : c], skip: 0 },
    { out: [], skip: n },
  ).out;

// Top-level boxes as they complete. Unknown top-level boxes (an `mfra`
// trailer) are dropped; a `moof` without a readable video time ends the
// stream with an error box.
export async function* boxes(body: ReadableStream<Uint8Array>): AsyncGenerator<Box> {
  const reader = body.getReader();
  // What has been read but is not yet a whole box stays as the chunks it came
  // in, joined once the box is complete: joining on every read copied a GOP's
  // mdat (megabytes) once per 64 KiB that arrived.
  const state: {
    pending: Uint8Array[];
    length: number;
    init: Uint8Array[];
    moof?: Uint8Array;
    track?: { id: number; timescale: number };
  } = { pending: [], length: 0, init: [] };
  // Closing the pipe when the consumer is done with it is what lets a
  // writer blocked on it (ffmpeg between segments) notice and exit.
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      state.pending.push(value);
      state.length += value.length;
      for (;;) {
        const h = state.length < 16 ? undefined : header(front(state.pending, 16), 0);
        if (!h || h.size < 8 || state.length < h.size) break;
        const box = front(state.pending, h.size);
        state.pending = dropFront(state.pending, h.size);
        state.length -= h.size;
        if (h.type === "ftyp") state.init = [box];
        else if (h.type === "moov") {
          state.track = videoTrack(box);
          if (!state.track) return yield { kind: "error", message: "fragmented MP4 has no video track" };
          yield {
            kind: "init",
            bytes: concat(
              [...state.init, box],
              state.init.reduce((n, c) => n + c.length, box.length),
            ),
          };
        } else if (h.type === "moof") state.moof = box;
        else if (h.type === "mdat" && state.moof && state.track) {
          const pts = fragmentPts(state.moof, state.track);
          if (pts === undefined || pts < 0)
            return yield {
              kind: "error",
              message: pts === undefined ? "moof without video tfdt" : `negative time ${pts}`,
            };
          yield { kind: "fragment", pts, bytes: concat([state.moof, box], state.moof.length + box.length) };
          state.moof = undefined;
        }
      }
    }
  } finally {
    await reader.cancel();
  }
}
