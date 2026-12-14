import { mkdir, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { parseJsonWith, Keyframes } from "@skoop/contract";
import { derived } from "./trickplay";
import { attemptAsync, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "keyframes";

export const keyframesPath = (video: string) => derived(video, "keyframes.json");

// The index next to the file, or nothing: absent, unreadable, or written for
// a different file of the same name all read the same way.
export const readKeyframes = (video: string): RA<Keyframes | undefined> =>
  attemptAsync(SCOPE, Promise.all([stat(video), Bun.file(keyframesPath(video)).text()]))
    .andThen(([s, text]) =>
      parseJsonWith(SCOPE, Keyframes, text).map((k) => (k.size === s.size && k.mtimeMs === s.mtimeMs ? k : undefined)),
    )
    .orElse(() => okAsync(undefined));

// The index beside the file, stamped with the file it describes.
export const writeKeyframes = (video: string, index: Pick<Keyframes, "offset" | "times">): RA<Keyframes> =>
  attemptAsync(SCOPE, stat(video)).andThen((s) => {
    const full: Keyframes = { offset: index.offset, times: index.times, size: s.size, mtimeMs: s.mtimeMs };
    const out = keyframesPath(video);
    return attemptAsync(
      SCOPE,
      mkdir(dirname(out), { recursive: true }).then(() => Bun.write(out, JSON.stringify(full))),
    ).map(() => full);
  });

export type Segment = { start: number; end: number };

// HLS segments must start on a keyframe (video is copied, never re-encoded)
// and the playlist declares every segment's exact length up front, so the
// layout is a pure function of the index: keyframes grouped into runs of at
// least `target` seconds, the last closing at the file's end. A file with 1 s
// GOPs gets 4 s segments, one with 10 s GOPs gets 10 s segments. A segment is
// remuxed before a player can have it, so its length is the wait on every
// start and seek: 4 s keeps the common 2 s and 4 s GOPs at one or two apiece.
// Keyframe times are millisecond ticks read back as floats, so a run that is
// exactly \`target\` long can come out a hair short: allow half a tick.
const TICK = 0.0005;
export const segments = (keyframes: Pick<Keyframes, "times">, duration: number, target = 4): Segment[] => {
  const [first, ...rest] = keyframes.times;
  if (first === undefined) return [];
  const out: Segment[] = [];
  const last = rest.reduce((start, t) => {
    if (t - start < target - TICK) return start;
    out.push({ start, end: t });
    return t;
  }, first);
  return duration > last ? [...out, { start: last, end: duration }] : out;
};

// How many segments, from the first, a remux can finish from a file that is
// on disk only up to `front` bytes from its start. The muxer closes segment n
// on the keyframe that opens n+1, so the bytes up to that Cluster are needed
// outright; the whole of segment n+1 on top is the margin for the audio
// interleaved behind that keyframe and the demuxer's read-ahead. The last two
// segments wait for the whole file, as does anything without positions.
export const listable = (
  keyframes: Pick<Keyframes, "times" | "positions">,
  segs: Segment[],
  front: number,
  size: number,
): number => {
  const at = new Map(keyframes.times.map((t, i) => [t, keyframes.positions?.[i]]));
  const need = (n: number) => {
    const after = segs[n + 2];
    return (after && at.get(after.start)) ?? size;
  };
  const short = segs.findIndex((_, n) => front < need(n));
  return short === -1 ? segs.length : short;
};
