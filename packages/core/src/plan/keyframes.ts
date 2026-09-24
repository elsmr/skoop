import { stat } from "node:fs/promises";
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

export type Segment = { start: number; end: number };

// HLS segments must start on a keyframe (video is copied, never re-encoded)
// and the playlist declares every segment's exact length up front, so the
// layout is a pure function of the index: keyframes grouped into runs of at
// least `target` seconds, the last closing at the file's end. A file with 1 s
// GOPs gets 6 s segments, one with 10 s GOPs gets 10 s segments.
// Keyframe times are millisecond ticks read back as floats, so a run that is
// exactly \`target\` long can come out a hair short: allow half a tick.
const TICK = 0.0005;
export const segments = (keyframes: Pick<Keyframes, "times">, duration: number, target = 6): Segment[] => {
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
