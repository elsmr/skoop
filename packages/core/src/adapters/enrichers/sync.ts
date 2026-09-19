import { readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { ResultAsync } from "neverthrow";
import { align, cuesOf, readSync, speechFrom, type Sync, syncPath, TEXT_SIDECARS } from "../../plan/sync";
import { decodeSubtitle } from "../../plan/subtitles";
import { attemptAsync, err, fail, okAsync, type RA } from "../../result";
import type { Check, Enricher, Outcome, Target } from "../../types";

const SCOPE = "sync";

export type SyncConfig = { enabled: boolean };

// Below this the best shift barely beats the runner-up; leaving the track
// alone is safer than moving it.
const MIN_CONFIDENCE = 0.1;
// Quieter than dialogue, louder than room tone. Gaps shorter than a breath
// are not silence.
const SILENCE = "silencedetect=n=-30dB:d=0.15";
const SPAWN_MS = 300_000;

const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const spawn = (cmd: string[]): RA<{ out: string; log: string; code: number }> =>
  fs(
    (async () => {
      const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", timeout: SPAWN_MS });
      const [out, log, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { out, log, code };
    })(),
  );

const stem = (f: string) => basename(f).replace(/\.[^.]+$/, "");

const sidecarsOf = (video: string): RA<string[]> =>
  fs(readdir(dirname(video))).map((names) =>
    names.filter((n) => TEXT_SIDECARS.has(extname(n).slice(1).toLowerCase()) && n.startsWith(`${stem(video)}.`)),
  );

const signed = (s: number) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(2)}s`;

const tools = (ffmpeg: string, ffprobe: string, nice: string | undefined) => {
  const niced = (cmd: string[]) => (nice ? [nice, "-n", "10", ...cmd] : cmd);

  const duration = (path: string): RA<number> =>
    spawn([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).andThen(
      ({ out, log, code }) => {
        const d = Number(out.trim());
        return code === 0 && Number.isFinite(d) && d > 0
          ? okAsync(d)
          : err(fail(SCOPE, log.trim() || `ffprobe exit ${code}`));
      },
    );

  // The whole first audio track, mono, decoded once and thrown away: only
  // the filter's log matters.
  const listen = (path: string): RA<Pick<Sync, "duration" | "speech">> =>
    duration(path).andThen((d) =>
      spawn(
        niced([ffmpeg, "-v", "info", "-nostdin", "-i", path, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "8000"]).concat(
          "-af",
          SILENCE,
          "-f",
          "null",
          "-",
        ),
      ).andThen(({ log, code }) =>
        code === 0
          ? okAsync({ duration: d, speech: speechFrom(log, d) })
          : err(fail(SCOPE, log.trim().split("\n").at(-1) || `ffmpeg exit ${code}`)),
      ),
    );

  const measure = (video: string, name: string, ref: Pick<Sync, "duration" | "speech">) =>
    fs(Bun.file(join(dirname(video), name)).bytes()).map((bytes) => {
      const a = align(ref.speech, cuesOf(decodeSubtitle(bytes)), ref.duration);
      return a.confidence >= MIN_CONFIDENCE ? a : { offset: 0, confidence: a.confidence };
    });

  const detect = (t: Target): RA<Outcome> =>
    ResultAsync.combine([sidecarsOf(t.path), readSync(t.path)]).andThen(([names, have]) => {
      if (names.length === 0) return okAsync<Outcome>({ status: "retry", note: "no sidecar subtitles yet" });
      const pending = names.filter((n) => have?.tracks[n] === undefined);
      if (pending.length === 0) return okAsync<Outcome>({ status: "skipped", note: "already synced" });
      const ref = have ? okAsync(have) : listen(t.path);
      return ref
        .andThen((r) =>
          ResultAsync.combine(pending.map((n) => measure(t.path, n, r).map((a) => [n, a] as const))).map((found) => ({
            r,
            found,
          })),
        )
        .andThen(({ r, found }) =>
          fs(stat(t.path)).andThen((s) => {
            const next: Sync = {
              duration: r.duration,
              speech: r.speech,
              tracks: { ...have?.tracks, ...Object.fromEntries(found) },
              size: s.size,
              mtimeMs: s.mtimeMs,
            };
            return fs(Bun.write(syncPath(t.path), JSON.stringify(next))).map((): Outcome => ({
              status: "done",
              note: found
                .map(([n, a]) => `${n.slice(stem(t.path).length + 1)} ${signed(a.offset)} (${a.confidence.toFixed(2)})`)
                .join(", "),
            }));
          }),
        );
    });

  return { detect };
};

export const syncEnricher = (
  ffmpeg: string | undefined,
  ffprobe: string | undefined,
  nice = Bun.which("nice") ?? undefined,
): Enricher => {
  const t = ffmpeg && ffprobe ? tools(ffmpeg, ffprobe, nice) : undefined;
  return {
    name: SCOPE,
    essential: false,
    apply: (target) => (t ? t.detect(target) : okAsync({ status: "skipped", note: "ffmpeg or ffprobe not found" })),
    test: () =>
      Promise.resolve<Check>(
        t
          ? { name: SCOPE, ok: true, detail: "sidecar subtitles aligned to the audio, one decode per file" }
          : { name: SCOPE, ok: false, detail: "ffmpeg or ffprobe not found" },
      ),
  };
};
