import { stat } from "node:fs/promises";
import * as v from "valibot";
import { replaceFile } from "../files";
import { fresh } from "./skips";
import { derived } from "./trickplay";
import { attemptAsync, okAsync, type RA } from "@skoop/std/result";

// Subtitle timing, the ffsubsync way: the audio and each subtitle track
// become one speech/silence sample per 10 ms, and the shift that lands the
// most subtitle time on speech is the offset. Scoring every shift is a
// cross-correlation, which one FFT does in n log n; a handful of framerate
// ratios are tried the same way.

export const timingPath = (video: string) => derived(video, "timing.json");

export const TEXT_SIDECARS = new Set(["srt", "vtt", "ass", "ssa"]);
// ffprobe codec names of embedded text tracks worth timing.
export const TEXT_STREAMS = new Set(["subrip", "srt", "ass", "ssa", "webvtt", "mov_text"]);

export type Interval = [number, number];

// Positive offset: show the subtitles later, matching the player's
// convention. `rate` multiplies the track's own times first: 23.976/24 when
// the track was timed for a 24 fps cut of a 23.976 fps file.
// `cues` and `sounds` (cues that describe a sound) say what kind of track it
// is when its flags do not; see `looks`.
export const Track = v.object({
  offset: v.number(),
  rate: v.number(),
  confidence: v.number(),
  cues: v.optional(v.number()),
  sounds: v.optional(v.number()),
  // A sidecar's `<size>:<mtimeMs>` when it was timed; another file under the
  // same name is timed again. Embedded tracks change only with the video.
  source: v.optional(v.string()),
});
export type Track = v.InferOutput<typeof Track>;
export const Timing = v.object({
  duration: v.number(),
  // Where the dialogue is, cached so a track that arrives later is timed
  // without decoding the file again.
  speech: v.array(v.tuple([v.number(), v.number()])),
  // Keyed by the sidecar's file name or `e<stream index>` for embedded tracks.
  tracks: v.record(v.string(), Track),
  // A viewer's own nudge on top of the measured offset, by the same keys.
  // Drift is a fact about the file, so one fix serves everyone.
  manual: v.optional(v.record(v.string(), v.number())),
  size: v.number(),
  mtimeMs: v.number(),
});
export type Timing = v.InferOutput<typeof Timing>;

export const readTiming = (video: string): RA<Timing | undefined> => fresh(video, Timing, timingPath(video));

// The tracks still to measure: new ones, ones timed before cues were
// counted, and sidecars replaced since.
export const untimed = <T extends { key: string; source?: string }>(tracks: T[], have: Timing | undefined): T[] =>
  tracks.filter((x) => {
    const t = have?.tracks[x.key];
    return t?.cues === undefined || t.source !== x.source;
  });

// Before the enricher has listened to the file there is no timing.json; the
// nudge goes into one with no speech, which the enricher fills in later.
export const nudgeTiming = (video: string, key: string, seconds: number): RA<Timing> =>
  readTiming(video)
    .andThen((have) =>
      have
        ? okAsync(have)
        : attemptAsync("timing", stat(video)).map((s): Timing => ({
            duration: 0,
            speech: [],
            tracks: {},
            size: s.size,
            mtimeMs: s.mtimeMs,
          })),
    )
    .andThen((t) => {
      const { [key]: _, ...rest } = t.manual ?? {};
      const manual = seconds === 0 ? rest : { ...rest, [key]: seconds };
      const next: Timing = { ...t, manual: Object.keys(manual).length ? manual : undefined };
      return attemptAsync("timing", replaceFile(timingPath(video), JSON.stringify(next))).map(() => next);
    });

// ebur128 logs momentary loudness every 100 ms. Film dialogue is louder
// than the score under it but not by a fixed amount, so the line is drawn at
// a percentile of this track rather than in dB: the loudest 40% of frames are
// speech. Gaps shorter than a breath are closed, blips shorter than a word
// dropped.
const LOUD_FRACTION = 0.4;
const FRAME = 0.1;
const GAP = 0.3;
const MIN_RUN = 0.4;

export const speechFrom = (log: string): Interval[] => {
  const frames = [...log.matchAll(/ t: *([\d.]+) .*? M: *(-?[\d.]+)/g)].map((m): [number, number] => [
    Number(m[1]),
    Number(m[2]),
  ]);
  const heard = frames.map(([, m]) => m).filter((m) => m > -100);
  if (heard.length === 0) return [];
  const threshold = heard.toSorted((a, b) => a - b)[Math.floor(heard.length * (1 - LOUD_FRACTION))] ?? 0;
  const runs: Interval[] = [];
  for (const [t, m] of frames) {
    if (m < threshold) continue;
    const last = runs.at(-1);
    if (last && t - FRAME - last[1] <= GAP) last[1] = t;
    else runs.push([t - FRAME, t]);
  }
  return runs.filter(([s, e]) => e - s >= MIN_RUN);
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

// "[door slams]", "(LAUGHING)": what an SDH track carries and a plain one does not.
const SOUND = /\[[^\]\n]+\]|\([A-Z][A-Z .,'!?-]+\)/;
export const soundsOf = (text: string): number =>
  text
    .split(/\r?\n\s*\r?\n|\r?\n(?=Dialogue:)/)
    .filter((b) => (b.includes("-->") || b.trimStart().startsWith("Dialogue:")) && SOUND.test(b)).length;

// Release groups often tag forced, full and SDH tracks all just "eng". A forced
// track carries only the foreign lines, so far fewer cues than the fullest one
// in its language; an SDH track describes sounds.
const FORCED_SHARE = 0.2;
const SDH_SHARE = 0.1;
export const looks = (
  t: Pick<Track, "cues" | "sounds"> | undefined,
  sameLanguage: (Pick<Track, "cues"> | undefined)[],
): { forced: boolean; sdh: boolean } => {
  const most = Math.max(0, ...sameLanguage.map((s) => s?.cues ?? 0));
  const forced = t?.cues !== undefined && t.cues < most * FORCED_SHARE;
  return { forced, sdh: !forced && !!t?.cues && (t.sounds ?? 0) > t.cues * SDH_SHARE };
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

// Subtitles timed for one cut of a film and played against another drift by
// the ratio of the framerates. PAL speed-up and 24 vs 23.976 cover what shows
// up in practice.
const RATES = [1, 23.976 / 24, 24 / 23.976, 23.976 / 25, 25 / 23.976, 24 / 25, 25 / 24];

type Fit = { offset: number; score: number; confidence: number };

const correlate = (speech: Interval[], cues: Interval[], duration: number): Fit => {
  const end = Math.max(duration, ...cues.map(([, e]) => e));
  const n = Math.ceil(end * RATE) + 1;
  const size = 2 ** Math.ceil(Math.log2(2 * n));
  const ar = new Float64Array(size).fill(-1, 0, n);
  const ai = new Float64Array(size);
  paint(ar, speech, 1);
  const br = new Float64Array(size);
  const bi = new Float64Array(size);
  paint(br, cues, 1);
  // Every cue sample on speech: the best any shift could score.
  const mass = br.reduce((a, x) => a + x, 0);
  if (mass === 0) return { offset: 0, score: 0, confidence: 0 };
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
  // Scores run from -mass (all on silence) to mass (all on speech); the
  // margin over the runner-up is what says the shift is not a coincidence.
  return {
    offset: Math.round((from + to) / 2) / RATE,
    score: peak / mass,
    confidence: Math.min(1, Math.max(0, (peak - rival) / mass)),
  };
};

// The rate and shift that put the most subtitle time on speech and the least
// on silence. `confidence` is how far the best shift beats the runner-up at
// that rate (0: a tie; 1: nothing else comes close).
export const align = (speech: Interval[], cues: Interval[], duration: number): Track => {
  const fits = RATES.map((rate) => ({
    rate,
    ...correlate(
      speech,
      cues.map(([s, e]): Interval => [s * rate, e * rate]),
      duration,
    ),
  }));
  // Speech widened by music puts every cue on speech at neighbouring rates
  // too; that tie is float noise, so it goes to the earlier rate, 1 first.
  const { score: _, ...best } = fits.reduce((b, x) => (x.score > b.score + 1e-9 ? x : b));
  return best;
};
