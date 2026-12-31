import { mkdir, rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { patient, replaceFile } from "../../files";
import * as v from "valibot";
import { type Hwaccel, keyframeOnly } from "../../plan/hwaccel";
import { ffmpegArgs, readTrickplay, type TrickplayConfig, TrickplayInfo, trickplayPaths } from "../../plan/trickplay";
import { log } from "../../log";
import { type Check, type Enricher, type Probe, type Target, doc } from "@skoop/contract";
import type { Accel } from "../hwaccel";
import type { EnricherModule } from "./module";
import { attemptAsync, err, fail, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "trickplay";

const schema = v.optional(
  doc(
    v.strictObject({
      enabled: v.optional(v.boolean(), false),
      interval: v.optional(doc(v.number(), "Seconds between thumbnails."), 15),
      width: v.optional(doc(v.number(), "Thumbnail width in pixels."), 240),
      tile: v.optional(doc(v.number(), "Thumbnails per sheet row and column."), 10),
      quality: v.optional(doc(v.number(), "ffmpeg JPEG qscale, 2 (best) to 31."), 6),
    }),
    "Seek-preview sheets for the web player, one keyframe-only ffmpeg pass per file into <title>/.skoop/. Decoded on the GPU when [hwaccel] finds one.",
  ),
  {},
);

const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

export const trickplayEnricher = (
  cfg: TrickplayConfig,
  ffmpeg: string | undefined,
  accel: Accel,
  probe: Probe,
  nice = Bun.which("nice") ?? undefined,
): Enricher => {
  // One ffmpeg pass into a fresh tmp dir. The GPU pass is tried first when
  // there is one; a codec it rejects (or a mid-stream reinit its filter
  // graph cannot follow) is logged and the software pass still has to
  // prove, so its error is the one reported.
  const cut = (bin: string, t: Target, tmp: string, hw?: Hwaccel, pixFmt?: string): RA<void> => {
    const args = ffmpegArgs(cfg, t.path, join(tmp, "%d.jpg"), hw, pixFmt);
    const cmd = [...(nice ? [nice, "-n", "10"] : []), bin, ...args];
    return fs(patient(() => rm(tmp, { recursive: true, force: true })).then(() => mkdir(tmp, { recursive: true })))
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

  // The GPU path needs the source bit depth; the software path does not look.
  const pixFmtOf = (path: string) =>
    probe.streams(path).map((info) => info?.streams.find((s) => s.type === "video")?.pixFmt);

  const run = (bin: string, t: Target): RA<TrickplayInfo> => {
    const out = trickplayPaths(t.path);
    const tmp = out.tmp;
    const sw = () => cut(bin, t, tmp);
    const usable = (d: { active?: Hwaccel }) => (d.active && keyframeOnly(d.active.kind) ? d.active : undefined);
    return accel
      .detect()
      .map(usable)
      .orElse(() => okAsync(undefined))
      .andThen((hw) =>
        hw
          ? pixFmtOf(t.path)
              .andThen((pixFmt) => cut(bin, t, tmp, hw, pixFmt))
              .orElse((f) => {
                // The first line names the cause; what follows is ffmpeg's filter-graph dump.
                const why = f.message.split("\n")[0] ?? f.message;
                log.warn("trickplay: hardware decode failed, software instead", {
                  file: basename(t.path),
                  hwaccel: hw.kind,
                  err: why,
                });
                return sw();
              })
          : sw(),
      )
      .andThen(() => fs(Array.fromAsync(new Bun.Glob("*.jpg").scan(tmp))))
      .andThen((names) =>
        names.length === 0
          ? err(fail(SCOPE, "ffmpeg produced no sheets"))
          : fs(
              Promise.all(
                names.map((n) => patient(() => rename(join(tmp, n), out.sheet(Number(n.replace(".jpg", "")))))),
              ),
            ),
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
      .andThen((info) => fs(replaceFile(out.info, JSON.stringify(info))).map(() => info))
      .andTee(() => fs(patient(() => rm(tmp, { recursive: true, force: true }))));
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
      ffmpeg
        ? accel
            .detect()
            .map((d) =>
              !d.active
                ? "software decode"
                : keyframeOnly(d.active.kind)
                  ? `${d.active.kind} decode`
                  : `software decode (${d.active.kind} decodes every frame, slower than keyframes only)`,
            )
            .unwrapOr("software decode")
            .then((how): Check => ({ name: SCOPE, ok: true, detail: `${cfg.width}px every ${cfg.interval}s, ${how}` }))
        : Promise.resolve<Check>({ name: SCOPE, ok: false, detail: "ffmpeg not found" }),
  };
};

export const trickplay: EnricherModule<"trickplay", typeof schema> = {
  schemas: { trickplay: schema },
  build: ({ trickplay: cfg }, d) => (cfg.enabled ? trickplayEnricher(cfg, d.ffmpeg, d.accel, d.probe) : undefined),
};
