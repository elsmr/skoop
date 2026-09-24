import { stat } from "node:fs/promises";
import * as v from "valibot";
import { parseJsonWith, type Skip, Skips } from "@skoop/contract";
import { derived } from "./trickplay";
import { attemptAsync, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "skips";

export const skipsPath = (video: string) => derived(video, "skips.json");
export const chromaPath = (video: string) => derived(video, "chroma.json");

// Chromaprint's frame hop at its fixed 11025 Hz input.
export const CHROMA_RATE = 11025 / 1365;

// Fingerprints of the stretches that were listened to, kept so a sibling
// arriving later is matched without decoding this file again. Frames are
// chromaprint's 32-bit words, little-endian, base64.
export const Chroma = v.object({
  head: v.optional(v.object({ to: v.number(), data: v.string() })),
  tail: v.optional(v.object({ from: v.number(), data: v.string() })),
  size: v.number(),
  mtimeMs: v.number(),
});
export type Chroma = v.InferOutput<typeof Chroma>;

export const fresh = <T extends { size: number; mtimeMs: number }>(
  video: string,
  schema: v.GenericSchema<unknown, T>,
  path: string,
) =>
  attemptAsync(SCOPE, Promise.all([stat(video), Bun.file(path).text()]))
    .andThen(([s, text]) =>
      parseJsonWith(SCOPE, schema, text).map((k) => (k.size === s.size && k.mtimeMs === s.mtimeMs ? k : undefined)),
    )
    .orElse(() => okAsync(undefined));

export const readSkips = (video: string): RA<Skips | undefined> => fresh(video, Skips, skipsPath(video));
export const readChroma = (video: string): RA<Chroma | undefined> => fresh(video, Chroma, chromaPath(video));

export const encodeFrames = (f: Uint32Array) => new Uint8Array(f.buffer, f.byteOffset, f.byteLength).toBase64();
export const decodeFrames = (b64: string) => {
  const bytes = Uint8Array.fromBase64(b64);
  return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
};

export type Chapter = { start: number; end: number; title?: string };

// Releases that carry named chapters name them a few ways; anything else
// ("Chapter 3") says nothing.
const INTRO = /^(intro|opening|op|main title|title sequence|titles?|opening credits)\b/i;
const CREDITS = /^(end )?credits|^outro|^ending|^closing credits/i;

export const fromChapters = (chapters: readonly Chapter[]): Skip[] =>
  chapters.flatMap((c): Skip[] => {
    const kind = INTRO.test(c.title ?? "") ? "intro" : CREDITS.test(c.title ?? "") ? "credits" : undefined;
    return kind ? [{ kind, start: c.start, end: c.end, source: "chapter", confirmed: true }] : [];
  });

const popcount = (x: number) => {
  const a = x - ((x >>> 1) & 0x55555555);
  const b = (a & 0x33333333) + ((a >>> 2) & 0x33333333);
  return (((b + (b >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

export type Run = { a: [number, number]; b: [number, number] };

// The longest stretch the two fingerprints share at any alignment, in
// frames: frames within `maxBits` count as the same sound, up to `maxGap`
// consecutive misses are tolerated inside a run (a different encode drops a
// frame here and there), and nothing under `minFrames` is a run. Quadratic
// in the window length, which is why callers listen to minutes, not hours.
export const sharedRun = (
  a: Uint32Array,
  b: Uint32Array,
  { minFrames, maxBits = 8, maxGap = 8 }: { minFrames: number; maxBits?: number; maxGap?: number },
): Run | undefined => {
  let best: { n: number; aStart: number; off: number } | undefined;
  for (let off = -b.length + minFrames; off <= a.length - minFrames; off++) {
    const lo = Math.max(0, -off);
    const hi = Math.min(a.length, b.length - off);
    let start = -1;
    let last = -1;
    for (let i = lo; i < hi; i++) {
      if (popcount((a[i] ?? 0) ^ (b[i + off] ?? 0)) <= maxBits) {
        if (start < 0 || i - last > maxGap) start = i;
        last = i;
        const n = last - start + 1;
        if (n >= minFrames && (best === undefined || n > best.n)) best = { n, aStart: start, off };
      }
    }
  }
  if (!best) return undefined;
  const aEnd = best.aStart + best.n;
  return { a: [best.aStart, aEnd], b: [best.aStart + best.off, aEnd + best.off] };
};

export const seconds = (frames: number, offset = 0) => Math.round((offset + frames / CHROMA_RATE) * 10) / 10;

// Black frames ffmpeg reported, as [start, end] pairs, from its log lines.
export const blackRuns = (log: string, offset = 0): [number, number][] =>
  [...log.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map(([, s, e]) => [
    offset + Number(s),
    offset + Number(e),
  ]);

// A crowd-sourced time is believed when the picture cuts to black within
// `slack` seconds of it: the cut is where this release actually has it.
export const nearBlack = (runs: readonly [number, number][], t: number, slack = 15) =>
  runs.some(([s, e]) => s <= t + slack && e >= t - slack);

// One skip per kind, the surest source first: what the file says about
// itself, then what it shares with a sibling, then what a crowd says. A
// network ident is not worth a button.
const RANK: Record<Skip["source"], number> = { chapter: 0, fingerprint: 1, crowd: 2 };
export const MIN_INTRO = 10;
export const merge = (skips: readonly Skip[]): Skip[] =>
  (["intro", "credits"] as const).flatMap((kind) => {
    const pick = skips
      .filter((s) => s.kind === kind && (s.end === undefined || s.end - s.start >= MIN_INTRO))
      .toSorted((x, y) => Number(y.confirmed) - Number(x.confirmed) || RANK[x.source] - RANK[y.source])[0];
    return pick ? [pick] : [];
  });
