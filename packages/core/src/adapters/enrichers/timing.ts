import { readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { replaceFile } from "../../files";
import * as v from "valibot";
import { decodeSubtitle } from "../../plan/subtitles";
import {
  align,
  cuesOf,
  readTiming,
  soundsOf,
  speechFrom,
  TEXT_SIDECARS,
  TEXT_STREAMS,
  type Timing,
  timingPath,
  type Track,
  untimed,
} from "../../plan/timing";
import { parse, type Check, type Enricher, type EnrichOutcome, type Target, doc } from "@skoop/contract";
import { run as spawnRun } from "../process";
import type { EnricherModule } from "./module";
import { attempt, attemptAsync, err, fail, okAsync, type RA, ResultAsync } from "@skoop/std/result";

const SCOPE = "subtitle_timing";

const schema = v.optional(
  doc(
    v.strictObject({ enabled: v.optional(v.boolean(), true) }),
    "Timing offset of each sidecar subtitle against the audio, for the web player to apply by default: the first audio track decoded once per file, then one alignment per subtitle.",
  ),
  {},
);

// Below this the best fit barely beats the runner-up; leaving the track
// alone is safer than moving it. A right answer on a scored film lands
// around 0.1, shuffled cues around 0.003.
const MIN_CONFIDENCE = 0.03;
// The speech band, then loudness every 100 ms. `peak=none` skips the
// true-peak pass, which is not needed and is the filter's expensive part.
const LISTEN = "highpass=f=200,lowpass=f=3500,ebur128=peak=none";
const SPAWN_MS = 600_000;

const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const spawn = (cmd: string[]): RA<{ out: Uint8Array; log: string; code: number }> =>
  spawnRun(SCOPE, cmd, SPAWN_MS).map((r) => ({ ...r, log: r.stderr }));

const num = v.pipe(v.string(), v.transform(Number), v.number());
const Probe = v.object({
  format: v.object({ duration: num }),
  streams: v.array(
    v.object({
      index: v.number(),
      codec_type: v.string(),
      codec_name: v.optional(v.string()),
      channel_layout: v.optional(v.string()),
    }),
  ),
});

const stem = (f: string) => basename(f).replace(/\.[^.]+$/, "");

const sidecarsOf = (video: string): RA<{ name: string; source: string }[]> =>
  fs(readdir(dirname(video))).andThen((names) =>
    ResultAsync.combine(
      names
        .filter((n) => TEXT_SIDECARS.has(extname(n).slice(1).toLowerCase()) && n.startsWith(`${stem(video)}.`))
        .map((name) => fs(stat(join(dirname(video), name))).map((s) => ({ name, source: `${s.size}:${s.mtimeMs}` }))),
    ),
  );

const signed = (s: number) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(2)}s`;
const describe = (name: string, t: Track) =>
  `${name} ${signed(t.offset)}${t.rate === 1 ? "" : ` ×${t.rate.toFixed(4)}`} (${t.confidence.toFixed(2)})`;

const tools = (ffmpeg: string, ffprobe: string, nice: string | undefined, fetchesSubtitles: boolean) => {
  const niced = (cmd: string[]) => (nice ? [nice, "-n", "10", ...cmd] : cmd);

  const probe = (path: string) =>
    spawn(
      [
        ffprobe,
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=index,codec_type,codec_name,channel_layout",
      ].concat("-of", "json", path),
    )
      .andThen(({ out, log, code }) =>
        code === 0
          ? attempt(SCOPE, (): unknown => JSON.parse(new TextDecoder().decode(out))).andThen(parse(SCOPE, Probe))
          : err(fail(SCOPE, log.trim() || `ffprobe exit ${code}`)),
      )
      .map((p) => ({
        duration: p.format.duration,
        audio: p.streams.find((s) => s.codec_type === "audio"),
        texts: p.streams.filter((s) => s.codec_type === "subtitle" && TEXT_STREAMS.has(s.codec_name ?? "")),
      }));

  // The first audio track decoded once and thrown away; only the filter's
  // log matters. Dialogue sits in the centre channel of a surround mix, so
  // that alone is listened to when there is one.
  const listen = (path: string, centre: boolean, duration: number): RA<Pick<Timing, "duration" | "speech">> =>
    spawn(
      niced(
        [ffmpeg, "-v", "info", "-nostdin", "-i", path, "-map", "0:a:0", "-vn"].concat(
          "-af",
          `${centre ? "pan=mono|c0=FC" : "aformat=channel_layouts=mono"},${LISTEN}`,
          "-f",
          "null",
          "-",
        ),
      ),
    ).andThen(({ log, code }) =>
      code === 0
        ? okAsync({ duration, speech: speechFrom(log) })
        : err(fail(SCOPE, log.trim().split("\n").at(-1) || `ffmpeg exit ${code}`)),
    );
  // Layouts with a centre: 3.0 up to 7.1, but not quad (FL FR BL BR).
  const hasCentre = (layout: string | undefined) =>
    layout !== undefined && (/^[3-7]\.\d/.test(layout) || /\bFC\b/.test(layout));

  const sidecarText = (video: string, name: string): RA<string> =>
    fs(Bun.file(join(dirname(video), name)).bytes()).map(decodeSubtitle);

  const embeddedText = (video: string, index: number): RA<string> =>
    spawn(niced([ffmpeg, "-v", "error", "-nostdin", "-i", video, "-map", `0:${index}`, "-f", "srt", "pipe:1"])).andThen(
      ({ out, log, code }) =>
        code === 0 ? okAsync(new TextDecoder().decode(out)) : err(fail(SCOPE, log.trim() || `ffmpeg exit ${code}`)),
    );

  const measure = (text: RA<string>, ref: Pick<Timing, "duration" | "speech">): RA<Track> =>
    text.map((t) => {
      const cues = cuesOf(t);
      const a = align(ref.speech, cues, ref.duration);
      const kind = { cues: cues.length, sounds: soundsOf(t) };
      return a.confidence >= MIN_CONFIDENCE
        ? { ...a, ...kind }
        : { offset: 0, rate: 1, confidence: a.confidence, ...kind };
    });

  const detect = (t: Target): RA<EnrichOutcome> =>
    ResultAsync.combine([sidecarsOf(t.path), probe(t.path), readTiming(t.path)]).andThen(([names, p, have]) => {
      const tracks = [
        ...names.map(({ name, source }) => ({
          key: name,
          source,
          label: name.slice(stem(t.path).length + 1),
          text: () => sidecarText(t.path, name),
        })),
        ...p.texts.map((s) => ({
          key: `e${s.index}`,
          source: undefined,
          label: `#${s.index}`,
          text: () => embeddedText(t.path, s.index),
        })),
      ];
      // Retrying waits for the subtitles enricher; without one, nothing is coming.
      if (tracks.length === 0)
        return okAsync<EnrichOutcome>(
          fetchesSubtitles
            ? { status: "retry", note: "no text subtitles yet" }
            : { status: "skipped", note: "no text subtitles, and no subtitle provider configured" },
        );
      // Measured again (the speech is cached) when timed before cues were
      // counted, or when the sidecar was replaced.
      const pending = untimed(tracks, have);
      if (pending.length === 0) return okAsync<EnrichOutcome>({ status: "skipped", note: "already timed" });
      if (p.audio === undefined) return okAsync<EnrichOutcome>({ status: "skipped", note: "no audio track" });
      const centre = hasCentre(p.audio.channel_layout);
      // A timing.json holding only a viewer's nudge has not been listened to yet.
      const ref = have?.speech.length
        ? okAsync(have)
        : listen(t.path, centre, p.duration).orElse((f) => (centre ? listen(t.path, false, p.duration) : err(f)));
      return ref
        .andThen((r) =>
          ResultAsync.combine(pending.map((x) => measure(x.text(), r).map((a) => [x, a] as const))).map((found) => ({
            r,
            found,
          })),
        )
        .andThen(({ r, found }) =>
          // Read again: a viewer may have nudged a track while this one listened.
          ResultAsync.combine([fs(stat(t.path)), readTiming(t.path)]).andThen(([s, now]) => {
            const next: Timing = {
              duration: r.duration,
              speech: r.speech,
              tracks: {
                ...have?.tracks,
                ...Object.fromEntries(found.map(([x, a]) => [x.key, { ...a, source: x.source }])),
              },
              manual: now?.manual,
              size: s.size,
              mtimeMs: s.mtimeMs,
            };
            return fs(replaceFile(timingPath(t.path), JSON.stringify(next))).map((): EnrichOutcome => ({
              status: "done",
              note: found.map(([x, a]) => describe(x.label, a)).join(", "),
            }));
          }),
        );
    });

  return { detect };
};

export const timingEnricher = (
  ffmpeg: string | undefined,
  ffprobe: string | undefined,
  fetchesSubtitles: boolean,
  nice = Bun.which("nice") ?? undefined,
): Enricher => {
  const t = ffmpeg && ffprobe ? tools(ffmpeg, ffprobe, nice, fetchesSubtitles) : undefined;
  return {
    name: SCOPE,
    essential: false,
    apply: (target) => (t ? t.detect(target) : okAsync({ status: "skipped", note: "ffmpeg or ffprobe not found" })),
    test: () =>
      Promise.resolve<Check>(
        t
          ? { name: SCOPE, ok: true, detail: "text subtitles aligned to the dialogue, one decode per file" }
          : { name: SCOPE, ok: false, detail: "ffmpeg or ffprobe not found" },
      ),
  };
};

export const timing: EnricherModule<"subtitle_timing", typeof schema> = {
  schemas: { subtitle_timing: schema },
  build: ({ subtitle_timing: cfg }, d) =>
    cfg.enabled ? timingEnricher(d.ffmpeg, d.ffprobe, d.fetchesSubtitles) : undefined,
};
