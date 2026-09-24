import { readdir, stat } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { ResultAsync } from "neverthrow";
import * as v from "valibot";
import {
  blackRuns,
  CHROMA_RATE,
  type Chroma,
  chromaPath,
  decodeFrames,
  encodeFrames,
  fromChapters,
  merge,
  nearBlack,
  readChroma,
  readSkips,
  seconds,
  sharedRun,
  skipsPath,
} from "../../plan/skips";
import {
  attempt,
  attemptAsync,
  err,
  fail,
  okAsync,
  parse,
  type RA,
  type Check,
  type Enricher,
  type EnrichOutcome,
  type Skip,
  type Target,
  doc,
} from "@skoop/contract";
import { parseRelease, VIDEO_EXT } from "../../vocabulary/parse";
import { getJson } from "../http";
import { run as spawnRun } from "../process";
import type { EnricherModule } from "./module";

const SCOPE = "skips";

const schema = v.optional(
  doc(
    v.strictObject({
      enabled: v.optional(v.boolean(), true),
      crowd: v.optional(
        doc(v.boolean(), "Ask skipdb.tv and theintrodb.org for times this file has no evidence of its own."),
        true,
      ),
    }),
    "Where the intro and credits are, for the web player to skip and to count an episode watched: named chapters, audio an episode shares with its neighbours (a few minutes of each decoded once), crowd-sourced times checked against the picture.",
  ),
  {},
);

export type SkipsConfig = { enabled: boolean; crowd: boolean };

// How much of a file is listened to. An intro sits in the first few minutes
// of nearly every show; the head is widened once when nothing is shared
// there. Absolute caps keep a feature-length episode from costing more.
const HEAD_FIRST = 300;
const HEAD_MAX = 600;
const HEAD_RATIO = 0.25;
const TAIL_MAX = 240;
const TAIL_RATIO = 0.15;
const MIN_SHARED = 10;
// Longer than any title sequence: a two-parter's shared recap is not an intro.
const MAX_INTRO = 180;
// A sibling's intro ends at T, so this one's very likely does too: listen to
// T plus this before falling back to the flat window.
const PRIOR_SLACK = 60;
const MIN_FILE = 300;
const SPAWN_MS = 90_000;
const KINDS = ["intro", "credits"] as const;

const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const spawn = (cmd: string[]): RA<{ out: Uint8Array; log: string; code: number }> =>
  spawnRun(SCOPE, cmd, SPAWN_MS).map((r) => ({ ...r, log: r.stderr }));

const num = v.pipe(v.string(), v.transform(Number), v.number());
const ProbeOut = v.object({
  format: v.optional(v.object({ duration: v.optional(num) })),
  chapters: v.optional(
    v.array(
      v.object({ start_time: num, end_time: num, tags: v.optional(v.object({ title: v.optional(v.string()) })) }),
    ),
  ),
});

const Span = v.object({ start_ms: v.nullish(v.number()), end_ms: v.nullish(v.number()) });
type Span = v.InferOutput<typeof Span>;
// https://skipdb.tv — imdb-keyed, episodes only.
const SkipDb = v.object({
  segments: v.optional(v.object({ intro: v.nullish(Span), outro: v.nullish(Span) })),
});
// https://theintrodb.org — imdb or tmdb keyed; movies too.
const IntroDb = v.object({ intro: v.optional(v.array(Span)), credits: v.optional(v.array(Span)) });

const clock = (s: number) => {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s - m * 60)).padStart(2, "0")}`;
};
const describe = (skips: readonly Skip[]) =>
  skips.length === 0
    ? "nothing to skip"
    : skips
        .map(
          (s) => `${s.kind} ${clock(s.start)}${s.end ? `–${clock(s.end)}` : ""} (${s.source}${s.confirmed ? "" : "?"})`,
        )
        .join(", ");

const missing = (found: readonly Skip[]) => KINDS.filter((k) => !found.some((s) => s.kind === k));

const span = (kind: Skip["kind"], s: Span | null | undefined): Skip[] =>
  s && (s.start_ms != null || s.end_ms != null)
    ? [
        {
          kind,
          start: (s.start_ms ?? 0) / 1000,
          end: s.end_ms == null ? undefined : s.end_ms / 1000,
          source: "crowd",
          confirmed: false,
        },
      ]
    : [];

type Shared = { mine: Skip[]; theirs: Skip[]; sibling: string };

const tools = (cfg: SkipsConfig, ffmpeg: string, ffprobe: string, nice: string | undefined) => {
  const niced = (cmd: string[]) => (nice ? [nice, "-n", "10", ...cmd] : cmd);

  const probe = (path: string) =>
    spawn([ffprobe, "-v", "error", "-show_chapters", "-show_entries", "format=duration", "-of", "json", path])
      .andThen(({ out, log, code }) =>
        code === 0
          ? attempt(SCOPE, (): unknown => JSON.parse(new TextDecoder().decode(out))).andThen(parse(SCOPE, ProbeOut))
          : err(fail(SCOPE, log.trim() || `ffprobe exit ${code}`)),
      )
      .map((o) => ({
        duration: o.format?.duration,
        chapters: (o.chapters ?? []).map((c) => ({ start: c.start_time, end: c.end_time, title: c.tags?.title })),
      }));

  // Mono at chromaprint's own rate: the decoder does less and the muxer
  // would resample to it anyway.
  const fingerprint = (path: string, from: number, len: number): RA<Uint32Array> =>
    spawn(
      niced([
        ffmpeg,
        "-v",
        "error",
        "-ss",
        String(from),
        "-t",
        String(len),
        "-i",
        path,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        "11025",
        "-f",
        "chromaprint",
        "-fp_format",
        "raw",
        "-",
      ]),
    ).andThen(({ out, log, code }) =>
      code === 0
        ? okAsync(new Uint32Array(out.buffer, out.byteOffset, out.byteLength >> 2))
        : err(fail(SCOPE, log.trim() || `ffmpeg exit ${code}`)),
    );

  // Keyframes only: a coarse but near-free look for a fade to black.
  const black = (path: string, around: number, slack = 15): RA<[number, number][]> => {
    const from = Math.max(0, around - slack);
    return spawn(
      niced([
        ffmpeg,
        "-v",
        "info",
        "-skip_frame",
        "nokey",
        "-ss",
        String(from),
        "-t",
        String(slack * 2),
        "-i",
        path,
        "-map",
        "0:v:0",
        "-vf",
        "scale=160:-2,blackdetect=d=0:pix_th=0.10",
        "-f",
        "null",
        "-",
      ]),
    ).map(({ log }) => blackRuns(log, from));
  };

  const stamp = (path: string) => fs(stat(path)).map((s) => ({ size: s.size, mtimeMs: s.mtimeMs }));
  const write = (path: string, body: unknown) => fs(Bun.write(path, JSON.stringify(body)));

  // The cached fingerprints of a file's head and tail, computed when the
  // sidecar has none at least that long.
  const chromaOf = (path: string, duration: number, want: { head: number; tail: number }): RA<Chroma> =>
    ResultAsync.combine([readChroma(path), stamp(path)]).andThen(([have, st]) => {
      const from = duration - want.tail;
      const head =
        have?.head && have.head.to >= want.head
          ? okAsync(have.head)
          : fingerprint(path, 0, want.head).map((f) => ({ to: want.head, data: encodeFrames(f) }));
      const tail =
        have?.tail && have.tail.from <= from
          ? okAsync(have.tail)
          : fingerprint(path, from, want.tail + 5).map((f) => ({ from, data: encodeFrames(f) }));
      return ResultAsync.combine([head, tail]).andThen(([h, t]) => {
        const next: Chroma = { head: h, tail: t, ...st };
        const changed = h !== have?.head || t !== have?.tail;
        return (changed ? write(chromaPath(path), next) : okAsync(undefined)).map(() => next);
      });
    });

  // Episodes of the same season in the same folder, nearest first.
  const siblings = (t: Target): RA<string[]> => {
    const { season, episode } = t;
    if (season === undefined || episode === undefined) return okAsync([]);
    const dir = dirname(t.path);
    return fs(readdir(dir)).map((names) =>
      names
        .filter((n) => VIDEO_EXT.has(extname(n).slice(1).toLowerCase()) && join(dir, n) !== t.path)
        .flatMap((n) => {
          const p = parseRelease(n);
          const ep = p.episodes[0];
          return p.type === "episode" && p.season === season && ep !== undefined ? [{ n, ep }] : [];
        })
        .toSorted((x, y) => Math.abs(x.ep - episode) - Math.abs(y.ep - episode))
        .slice(0, 2)
        .map(({ n }) => join(dir, n)),
    );
  };

  // What this file and one sibling play in common: at the head that is the
  // intro, at the tail the credits. Both files learn from one comparison.
  const compare = (t: Target, duration: number, sibling: string, headLen: number): RA<Shared> =>
    probe(sibling).andThen((sp) => {
      const sd = sp.duration ?? duration;
      const want = { head: headLen, tail: Math.min(TAIL_MAX, duration * TAIL_RATIO, sd * TAIL_RATIO) };
      return ResultAsync.combine([chromaOf(t.path, duration, want), chromaOf(sibling, sd, want)]).map(([a, b]) => {
        const minFrames = Math.ceil(MIN_SHARED * CHROMA_RATE);
        const at = (kind: Skip["kind"], r: [number, number], from: number, open: boolean): Skip => ({
          kind,
          start: seconds(r[0], from),
          end: open ? undefined : seconds(r[1], from),
          source: "fingerprint",
          confirmed: true,
        });
        const run =
          a.head && b.head ? sharedRun(decodeFrames(a.head.data), decodeFrames(b.head.data), { minFrames }) : undefined;
        const head = run && run.a[1] - run.a[0] <= MAX_INTRO * CHROMA_RATE ? run : undefined;
        const tail =
          a.tail && b.tail ? sharedRun(decodeFrames(a.tail.data), decodeFrames(b.tail.data), { minFrames }) : undefined;
        return {
          sibling,
          mine: [
            ...(head ? [at("intro", head.a, 0, false)] : []),
            ...(tail && a.tail ? [at("credits", tail.a, a.tail.from, true)] : []),
          ],
          theirs: [
            ...(head ? [at("intro", head.b, 0, false)] : []),
            ...(tail && b.tail ? [at("credits", tail.b, b.tail.from, true)] : []),
          ],
        };
      });
    });

  // Head windows to try, shortest first: where a sibling's intro ended, the
  // flat first window, then the wide one. Each must add a real stretch.
  const shared = (t: Target, duration: number): RA<Shared | "alone" | undefined> =>
    siblings(t).andThen((sibs) => {
      if (sibs.length === 0) return okAsync("alone" as const);
      return ResultAsync.combine(
        sibs.map((s) => readSkips(s).map((k) => k?.skips.find((x) => x.kind === "intro")?.end)),
      ).andThen((ends) => {
        const prior = ends.find((e): e is number => e !== undefined);
        const heads = [
          ...(prior !== undefined ? [Math.min(HEAD_FIRST, prior + PRIOR_SLACK)] : []),
          HEAD_FIRST,
          Math.min(HEAD_MAX, duration * HEAD_RATIO),
        ].filter((h, i, all) => i === 0 || h > (all[i - 1] ?? 0) + PRIOR_SLACK);
        const attempts = heads.flatMap((h) => sibs.map((s) => [h, s] as const));
        const tryEach = (i: number): RA<Shared | undefined> => {
          const next = attempts[i];
          if (!next) return okAsync(undefined);
          return compare(t, duration, next[1], next[0]).andThen((r) =>
            r.mine.some((s) => s.kind === "intro") ? okAsync(r) : tryEach(i + 1).map((later) => later ?? r),
          );
        };
        return tryEach(0);
      });
    });

  // Crowd times are for some release of this title; whether this file is
  // that release is for `confirm` to say. A provider that is down or has
  // never heard of the title contributes nothing.
  const crowd = (t: Target, wanted: readonly Skip["kind"][]): RA<Skip[]> => {
    const init = { timeoutMs: 8000, retries: 1 };
    const q = [
      `imdb_id=${t.item.imdbId}`,
      ...(t.season !== undefined ? [`season=${t.season}`] : []),
      ...(t.episode !== undefined ? [`episode=${t.episode}`] : []),
    ].join("&");
    const quiet = <T>(ra: RA<T>): RA<T | undefined> => ra.orElse(() => okAsync(undefined));
    const episode = t.season !== undefined && t.episode !== undefined;
    return ResultAsync.combine([
      episode ? quiet(getJson(SCOPE, `https://skipdb.tv/api/segments?${q}`, SkipDb, init)) : okAsync(undefined),
      quiet(getJson(SCOPE, `https://api.theintrodb.org/v3/media?${q}`, IntroDb, init)),
    ]).map(([sk, idb]) =>
      [
        ...span("intro", sk?.segments?.intro),
        ...span("credits", sk?.segments?.outro),
        ...(idb?.intro ?? []).flatMap((s) => span("intro", s)),
        ...(idb?.credits ?? []).flatMap((s) => span("credits", s)),
      ].filter((s) => wanted.includes(s.kind)),
    );
  };

  // A cut to black near a crowd time is this release agreeing with it. An
  // intro is checked at both ends; one that starts the file has only its end.
  const confirm = (path: string, s: Skip): RA<Skip> => {
    const edges = (s.kind === "credits" ? [s.start] : [s.start, ...(s.end === undefined ? [] : [s.end])]).filter(
      (x) => x > 5,
    );
    if (edges.length === 0) return okAsync(s);
    return ResultAsync.combine(edges.map((x) => black(path, x))).map((runs) => ({
      ...s,
      confirmed: runs.some((r, i) => nearBlack(r, edges[i] ?? 0)),
    }));
  };

  const keep = (path: string, skips: Skip[]) => stamp(path).andThen((st) => write(skipsPath(path), { skips, ...st }));

  // `known`: what a sibling already taught this file; only the rest is looked for.
  const detect = (t: Target, known: Skip[]): RA<EnrichOutcome> =>
    probe(t.path).andThen(({ duration, chapters }) => {
      if (duration === undefined || duration < MIN_FILE)
        return okAsync<EnrichOutcome>({ status: "skipped", note: "too short to have an intro" });
      const own = merge([...known, ...fromChapters(chapters)]);
      const fromSiblings: RA<Shared | "alone" | undefined> =
        t.item.kind === "series" && missing(own).length ? shared(t, duration) : okAsync(undefined);
      return fromSiblings.andThen((sh) => {
        const found = merge([...own, ...(sh && sh !== "alone" ? sh.mine : [])]);
        const hints = cfg.crowd && missing(found).length ? crowd(t, missing(found)) : okAsync<Skip[]>([]);
        return hints
          .andThen((hs) => ResultAsync.combine(hs.map((h) => confirm(t.path, h))))
          .andThen((hs) => {
            const skips = merge([...found, ...hs]);
            // Nothing yet, and a second episode could change that: leave the row for later.
            if (skips.length === 0 && sh === "alone")
              return okAsync<EnrichOutcome>({ status: "retry", note: "waiting for a second episode" });
            // The sibling learned the same thing; spare it the wait for its own row.
            const teach =
              sh && sh !== "alone" && sh.theirs.length
                ? readSkips(sh.sibling).andThen((have) =>
                    have ? okAsync(undefined) : keep(sh.sibling, merge(sh.theirs)),
                  )
                : okAsync(undefined);
            return keep(t.path, skips)
              .andThen(() => teach)
              .map((): EnrichOutcome => ({ status: "done", note: describe(skips) }));
          });
      });
    });

  return { detect };
};

export const skipsEnricher = (
  cfg: SkipsConfig,
  ffmpeg: string | undefined,
  ffprobe: string | undefined,
  nice = Bun.which("nice") ?? undefined,
): Enricher => {
  const t = ffmpeg && ffprobe ? tools(cfg, ffmpeg, ffprobe, nice) : undefined;
  return {
    name: SCOPE,
    essential: false,
    apply: (target) => {
      if (!t) return okAsync({ status: "skipped", note: "ffmpeg or ffprobe not found" });
      return readSkips(target.path).andThen((have) =>
        // A sibling's comparison writes only what the two files share; the chapters and the
        // crowd are still to ask for the rest.
        have && missing(have.skips).length === 0
          ? okAsync({ status: "skipped" as const, note: "already detected" })
          : t.detect(target, have?.skips ?? []),
      );
    },
    test: () =>
      Promise.resolve<Check>(
        t
          ? {
              name: SCOPE,
              ok: true,
              detail: `chapters, audio shared between episodes${cfg.crowd ? ", crowd times checked against the picture" : ""}`,
            }
          : { name: SCOPE, ok: false, detail: "ffmpeg or ffprobe not found" },
      ),
  };
};

export const skips: EnricherModule<"skips", typeof schema> = {
  schemas: { skips: schema },
  build: ({ skips: cfg }, d) => (cfg.enabled ? skipsEnricher(cfg, d.ffmpeg, d.ffprobe) : undefined),
};
