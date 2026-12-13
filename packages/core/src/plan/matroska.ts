import { open } from "node:fs/promises";
import type { TorrentReader } from "@skoop/contract";
import { attemptAsync, err, errAsync, fail, okAsync, type RA } from "@skoop/std/result";
import { isMp4, mp4Points } from "./mp4";

const SCOPE = "matroska";

// Element ids, marker bits included, as they appear in the file.
const ID = {
  ebml: 0x1a45dfa3,
  segment: 0x18538067,
  seekHead: 0x114d9b74,
  seek: 0x4dbb,
  seekId: 0x53ab,
  seekPosition: 0x53ac,
  info: 0x1549a966,
  timestampScale: 0x2ad7b1,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackType: 0x83,
  cues: 0x1c53bb6b,
  cuePoint: 0xbb,
  cueTime: 0xb3,
  cueTrackPositions: 0xb7,
  cueTrack: 0xf7,
  cueClusterPosition: 0xf1,
  cluster: 0x1f43b675,
};
const VIDEO = 1;
// A Cues element bigger than this is not one we want to hold in memory.
const MAX_CUES = 32 * 1024 * 1024;

type Element = { id: number; size: number | undefined; head: number; body: number };

// Variable-length integer at `o`: length from the leading zero bits. Ids
// keep the marker bit, sizes drop it; an all-ones size means "unknown".
const vint = (b: Uint8Array, o: number, keepMarker: boolean) => {
  const first = b[o];
  if (first === undefined || first === 0) return undefined;
  const len = Math.clz32(first) - 24 + 1;
  if (o + len > b.length) return undefined;
  const marker = 1 << (8 - len);
  const start = keepMarker ? first : first & (marker - 1);
  const value = b.subarray(o + 1, o + len).reduce((acc, x) => acc * 256 + x, start);
  const unknown = !keepMarker && value === 2 ** (7 * len) - 1;
  return { value: unknown ? undefined : value, len };
};

const element = (b: Uint8Array, o: number): Element | undefined => {
  const id = vint(b, o, true);
  const size = id && vint(b, o + id.len, false);
  return id?.value === undefined || !size
    ? undefined
    : { id: id.value, size: size.value, head: o, body: o + id.len + size.len };
};

const uint = (b: Uint8Array, e: Element) =>
  b.subarray(e.body, e.body + (e.size ?? 0)).reduce((acc, x) => acc * 256 + x, 0);

// Children of a master element held in memory, in order. A loop, not a
// recursion: Cues can hold a CuePoint per keyframe, tens of thousands deep.
const children = (b: Uint8Array, from: number, to: number): Element[] => {
  const out: Element[] = [];
  for (let e = element(b, from); e && e.size !== undefined && e.body + e.size <= to; e = element(b, e.body + e.size))
    out.push(e);
  return out;
};
const child = (b: Uint8Array, e: Element, id: number) =>
  children(b, e.body, e.body + (e.size ?? 0)).find((c) => c.id === id);

// One video keyframe as the file's own index records it: when it shows, and
// where in the file the Cluster holding it begins.
export type CuePoint = { time: number; position: number };

// Positional reads, as a file on disk or a torrent still downloading offers them.
export type ByteSource = Pick<TorrentReader, "read" | "close">;

const fileSource = (path: string): RA<ByteSource> =>
  attemptAsync(SCOPE, open(path, "r")).map((fh) => ({
    read: (pos, len) =>
      attemptAsync(SCOPE, fh.read(new Uint8Array(len), 0, len, pos)).map((r) => r.buffer.subarray(0, r.bytesRead)),
    close: () => fh.close(),
  }));

// Where the file's own index says its keyframes are: its Cues, or an MP4's
// sample tables (see mp4Points). mkvmerge, MakeMKV and ffmpeg all write a
// CuePoint per video keyframe (or per cluster, whichever is sparser), so this
// replaces demuxing the whole file with a few small reads.
// Anything unexpected is a failure the caller falls back from, never a
// guess: a cue that is not on a keyframe would break every segment after it.
export const cuePoints = (
  source: string | ByteSource,
  label = typeof source === "string" ? source : "stream",
): RA<CuePoint[]> =>
  (typeof source === "string" ? fileSource(source) : okAsync(source)).andThen((src) => {
    const read = src.read;
    const bad = (why: string) => errAsync(fail(SCOPE, `${label}: ${why}`));

    // Segment data start and its first few children; the SeekHead is
    // normally first, the Cues normally last.
    const parse = read(0, 64 * 1024).andThen((head) => {
      const ebml = element(head, 0);
      if (isMp4(head)) return mp4Points(read, label);
      if (ebml?.id !== ID.ebml || ebml.size === undefined) return bad("not an EBML file");
      const seg = element(head, ebml.body + ebml.size);
      if (seg?.id !== ID.segment) return bad("no Segment");
      const base = seg.body;
      // Top-level elements up to the first Cluster, as far as the head reaches.
      const top: Element[] = [];
      const walk = (o: number) => {
        const e = element(head, o);
        if (!e || e.id === ID.cluster || e.size === undefined) return;
        top.push(e);
        if (e.body + e.size <= head.length) walk(e.body + e.size);
      };
      walk(base);
      const seekHead = top.find((e) => e.id === ID.seekHead);
      const seeks = seekHead
        ? children(head, seekHead.body, seekHead.body + (seekHead.size ?? 0))
            .filter((s) => s.id === ID.seek)
            .flatMap((s) => {
              const id = child(head, s, ID.seekId);
              const pos = child(head, s, ID.seekPosition);
              return id && pos ? [{ id: uint(head, id), pos: base + uint(head, pos) }] : [];
            })
        : [];
      // An element is loaded from the head when it is there whole, else via the SeekHead.
      const load = (id: number, name: string): RA<{ b: Uint8Array; e: Element }> => {
        const inHead = top.find((e) => e.id === id && e.size !== undefined && e.body + e.size <= head.length);
        if (inHead) return okAsync({ b: head, e: inHead });
        const at = seeks.find((s) => s.id === id)?.pos;
        if (at === undefined) return bad(`no ${name}`);
        return read(at, 16).andThen((h) => {
          const e = element(h, 0);
          if (e?.id !== id || e.size === undefined) return bad(`SeekHead points past ${name}`);
          if (e.size > MAX_CUES) return bad(`${name} is ${e.size} bytes`);
          return read(at, e.body + e.size).map((b) => ({ b, e }));
        });
      };
      return load(ID.info, "Info")
        .andThen(({ b, e }) => {
          const scale = child(b, e, ID.timestampScale);
          return okAsync(scale ? uint(b, scale) : 1_000_000);
        })
        .andThen((scale) =>
          load(ID.tracks, "Tracks").andThen(({ b, e }) => {
            const video = children(b, e.body, e.body + (e.size ?? 0))
              .filter((t) => t.id === ID.trackEntry)
              .find((t) => {
                const type = child(b, t, ID.trackType);
                return type && uint(b, type) === VIDEO;
              });
            const number = video && child(b, video, ID.trackNumber);
            return number ? okAsync({ scale, track: uint(b, number) }) : bad("no video track");
          }),
        )
        .andThen(({ scale, track }) =>
          load(ID.cues, "Cues").andThen(({ b, e }) => {
            const points = children(b, e.body, e.body + (e.size ?? 0))
              .filter((p) => p.id === ID.cuePoint)
              .flatMap((p) => {
                const time = child(b, p, ID.cueTime);
                const video = children(b, p.body, p.body + (p.size ?? 0))
                  .filter((c) => c.id === ID.cueTrackPositions)
                  .find((c) => {
                    const t = child(b, c, ID.cueTrack);
                    return t && uint(b, t) === track;
                  });
                const cluster = video && child(b, video, ID.cueClusterPosition);
                return time && cluster
                  ? [{ time: (uint(b, time) * scale) / 1e9, position: base + uint(b, cluster) }]
                  : [];
              });
            return points.length
              ? okAsync(points.toSorted((x, y) => x.time - y.time))
              : bad("Cues has no video entries");
          }),
        );
    });
    const close = () => attemptAsync(SCOPE, src.close());
    return parse.andThen((points) => close().map(() => points)).orElse((f) => close().andThen(() => err(f)));
  });
