import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { ffmpegArgs, readTrickplay, type TrickplayConfig, TrickplayInfo, trickplayPaths } from "../../plan/trickplay";
import { attemptAsync, err, fail, okAsync, type RA } from "../../result";
import type { Check, Enricher, Target } from "../../types";

const SCOPE = "trickplay";

const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

export const trickplayEnricher = (
  cfg: TrickplayConfig,
  ffmpeg: string | undefined,
  nice = Bun.which("nice") ?? undefined,
): Enricher => {
  // One ffmpeg pass into a fresh tmp dir. The GPU pass is tried first when
  // configured; whatever it fails on (no device, unsupported codec) the
  // software pass still has to prove, so its error is the one reported.
  const cut = (bin: string, t: Target, tmp: string, device?: string): RA<void> => {
    const cmd = [...(nice ? [nice, "-n", "10"] : []), bin, ...ffmpegArgs(cfg, t.path, join(tmp, "%d.jpg"), device)];
    return fs(rm(tmp, { recursive: true, force: true }).then(() => mkdir(tmp, { recursive: true })))
      .andThen(() =>
        fs(
          (async () => {
            const proc = Bun.spawn(cmd, { stdout: "ignore", stderr: "pipe" });
            const [errText, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
            return { errText, code };
          })(),
        ),
      )
      .andThen(({ errText, code }) =>
        code === 0 ? okAsync(undefined) : err(fail(SCOPE, `ffmpeg exit ${code}: ${errText.trim()}`)),
      );
  };

  const run = (bin: string, t: Target): RA<TrickplayInfo> => {
    const out = trickplayPaths(t.path);
    const tmp = out.tmp;
    const sw = () => cut(bin, t, tmp);
    return (cfg.hwaccel_device ? cut(bin, t, tmp, cfg.hwaccel_device).orElse(sw) : sw())
      .andThen(() => fs(Array.fromAsync(new Bun.Glob("*.jpg").scan(tmp))))
      .andThen((names) =>
        names.length === 0
          ? err(fail(SCOPE, "ffmpeg produced no sheets"))
          : fs(Promise.all(names.map((n) => rename(join(tmp, n), out.sheet(Number(n.replace(".jpg", ""))))))),
      )
      .andThen(() => fs(stat(t.path)))
      .map((s): TrickplayInfo => ({
        interval: cfg.interval,
        cols: cfg.tile,
        rows: cfg.tile,
        size: s.size,
        width: cfg.width,
        quality: cfg.quality,
      }))
      .andThen((info) => fs(Bun.write(out.info, JSON.stringify(info))).map(() => info))
      .andTee(() => fs(rm(tmp, { recursive: true, force: true })));
  };

  const current = (have: TrickplayInfo) =>
    have.interval === cfg.interval &&
    have.cols === cfg.tile &&
    have.width === cfg.width &&
    have.quality === cfg.quality;

  return {
    name: SCOPE,
    essential: false,
    apply: (t) => {
      if (ffmpeg === undefined) return okAsync({ status: "skipped", note: "ffmpeg not found" });
      return readTrickplay(t.path).andThen((have) =>
        have && current(have)
          ? okAsync({ status: "skipped" as const, note: "already generated" })
          : run(ffmpeg, t).map(() => ({ status: "done" as const, note: `${cfg.width}px/${cfg.interval}s` })),
      );
    },
    test: () =>
      Promise.resolve<Check>(
        ffmpeg
          ? { name: SCOPE, ok: true, detail: `${cfg.width}px every ${cfg.interval}s via ${ffmpeg}` }
          : { name: SCOPE, ok: false, detail: "ffmpeg not found" },
      ),
  };
};
