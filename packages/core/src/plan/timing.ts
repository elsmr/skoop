import * as v from "valibot";
import type { RA } from "../result";
import { fresh } from "./skips";
import { derived } from "./trickplay";

// Subtitle timing, the ffsubsync way: the audio and each sidecar become one
// speech/silence sample per 10 ms, and the shift that lands the most subtitle
// time on speech is the offset. Scoring every shift is a cross-correlation,
// which one FFT does in n log n.

export const timingPath = (video: string) => derived(video, "timing.json");

export const TEXT_SIDECARS = new Set(["srt", "vtt", "ass", "ssa"]);

export type Interval = [number, number];

// Positive offset: show the subtitles later, matching the player's convention.
export const Timing = v.object({
  duration: v.number(),
  // Where the audio is not silent, cached so a sidecar that arrives later is
  // timed without decoding the file again.
  speech: v.array(v.tuple([v.number(), v.number()])),
  // Keyed by the sidecar's file name.
  tracks: v.record(v.string(), v.object({ offset: v.number(), confidence: v.number() })),
  size: v.number(),
  mtimeMs: v.number(),
});
export type Timing = v.InferOutput<typeof Timing>;

export const readTiming = (video: string): RA<Timing | undefined> => fresh(video, Timing, timingPath(video));

// ffmpeg's silencedetect reports every silence as a start and, unless the
// file ends in it, an end. What is left is speech (or music: an energy
// detector cannot tell, and the alignment does not need it to).
export const speechFrom = (log: string, duration: number): Interval[] => {
  const marks = [...log.matchAll(/silence_(start|end): (-?[\d.]+)/g)].map((m): [string, number] => [
    m[1] ?? "",
    Number(m[2]),
  ]);
  const silences = marks.reduce<{ open?: number; out: Interval[] }>(
    (acc, [kind, at]) =>
      kind === "start"
        ? { ...acc, open: at }
        : acc.open === undefined
          ? acc
          : { out: [...acc.out, [acc.open, at]], open: undefined },
    { out: [] },
  );
  const tail: Interval[] = silences.open === undefined ? [] : [[silences.open, duration]];
  const closed = [...silences.out, ...tail];
  const { at, out } = closed.reduce<{ at: number; out: Interval[] }>(
    (acc, [s, e]) => ({ at: Math.max(acc.at, e), out: s > acc.at ? [...acc.out, [acc.at, s]] : acc.out }),
    { at: 0, out: [] },
  );
  return at < duration ? [...out, [at, duration]] : out;
};

const SRT_TIME = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/;
const SRT_CUE = new RegExp(`${SRT_TIME.source}\\s*-->\\s*${SRT_TIME.source}`, "g");
const ASS_CUE = /^Dialogue:\s*\d+,(\d+):(\d{2}):(\d{2})\.(\d{2}),(\d+):(\d{2}):(\d{2})\.(\d{2}),/gm;

const clock = (h: string, m: string, s: string, frac: string) =>
  Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(frac.padEnd(3, "0")) / 1000;

// When each cue is on screen, for SRT, WebVTT and ASS/SSA text.
export const cuesOf = (text: string): Interval[] => {
  const pair = (m: RegExpMatchArray, frac: (f: string) => string): Interval => {
    const [, h1 = "0", m1 = "0", s1 = "0", f1 = "0", h2 = "0", m2 = "0", s2 = "0", f2 = "0"] = m;
    return [clock(h1, m1, s1, frac(f1)), clock(h2, m2, s2, frac(f2))];
  };
  const srt = [...text.matchAll(SRT_CUE)].map((m) => pair(m, (f) => f));
  const ass = [...text.matchAll(ASS_CUE)].map((m) => pair(m, (f) => `${f}0`));
  return [...srt, ...ass].filter(([s, e]) => e > s);
};

// In-place iterative radix-2 FFT; `re.length` must be a power of two. The
// canonical mutable loop: a pure version would allocate log n arrays of it.
const fft = (re: Float64Array, im: Float64Array, inverse: boolean) => {
  const n = re.length;
  const swap = (a: Float64Array, i: number, j: number) => {
    const t = a[i] ?? 0;
    a[i] = a[j] ?? 0;
    a[j] = t;
  };
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      swap(re, i, j);
      swap(im, i, j);
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j;
        const b = a + half;
        const ar = re[a] ?? 0;
        const ai = im[a] ?? 0;
        const br = re[b] ?? 0;
        const bi = im[b] ?? 0;
        const vr = br * cr - bi * ci;
        const vi = br * ci + bi * cr;
        re[b] = ar - vr;
        im[b] = ai - vi;
        re[a] = ar + vr;
        im[a] = ai + vi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  if (inverse)
    for (let i = 0; i < n; i++) {
      re[i] = (re[i] ?? 0) / n;
      im[i] = (im[i] ?? 0) / n;
    }
};

const RATE = 100;
// Farther than a missing recap or a longer studio card would move things.
const MAX_SHIFT = 180;
// A second peak this close is the same alignment, not a rival.
const SAME = 1;
const PLATEAU = 0.98;

const paint = (out: Float64Array, intervals: Interval[], value: number) => {
  for (const [s, e] of intervals) {
    const to = Math.min(out.length, Math.ceil(e * RATE));
    for (let i = Math.max(0, Math.floor(s * RATE)); i < to; i++) out[i] = value;
  }
};

export type Alignment = { offset: number; confidence: number };

// The shift, in seconds, that puts the most subtitle time on speech and the
// least on silence. `confidence` is how far the best shift beats the runner-up
// (0: a tie; 1: nothing else comes close). Not a rate correction: subtitles
// timed for another framerate drift, and this only fixes where they start.
export const align = (speech: Interval[], cues: Interval[], duration: number): Alignment => {
  const end = Math.max(duration, ...cues.map(([, e]) => e));
  const n = Math.ceil(end * RATE) + 1;
  const size = 2 ** Math.ceil(Math.log2(2 * n));
  const ar = new Float64Array(size).fill(-1, 0, n);
  const ai = new Float64Array(size);
  paint(ar, speech, 1);
  const br = new Float64Array(size);
  const bi = new Float64Array(size);
  paint(br, cues, 1);
  fft(ar, ai, false);
  fft(br, bi, false);
  // A · conj(B): c[k] = Σ speech[t + k] · cues[t], the score of shifting cues by k.
  for (let i = 0; i < size; i++) {
    const [xr, xi, yr, yi] = [ar[i] ?? 0, ai[i] ?? 0, br[i] ?? 0, bi[i] ?? 0];
    ar[i] = xr * yr + xi * yi;
    ai[i] = xi * yr - xr * yi;
  }
  fft(ar, ai, true);
  const span = MAX_SHIFT * RATE;
  const at = (k: number) => ar[(k + size) % size] ?? 0;
  const shifts = Array.from({ length: 2 * span + 1 }, (_, i) => i - span);
  const top = shifts.reduce((b, k) => (at(k) > at(b) ? k : b), 0);
  const peak = at(top);
  // Music widens the detected speech, so the true shift sits on a plateau
  // rather than a spike: take its middle, and look for rivals beyond it.
  const flat = (k: number) => at(k) >= peak * PLATEAU;
  const lo = shifts
    .filter((k) => k <= top)
    .toReversed()
    .findIndex((k) => !flat(k));
  const hi = shifts.filter((k) => k >= top).findIndex((k) => !flat(k));
  const from = lo < 0 ? -span : top - lo + 1;
  const to = hi < 0 ? span : top + hi - 1;
  const rival = shifts.reduce(
    (m, k) => (k < from - SAME * RATE || k > to + SAME * RATE ? Math.max(m, at(k)) : m),
    -Infinity,
  );
  const confidence = peak <= 0 ? 0 : Math.max(0, (peak - rival) / peak);
  return { offset: Math.round((from + to) / 2) / RATE, confidence };
};
