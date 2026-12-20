import { readdir } from "node:fs/promises";
import {
  type Candidate,
  candidates,
  describeRejected,
  driverOf,
  filterNames,
  hint,
  type Hwaccel,
  hwaccelNames,
  type Mode,
  probeArgs,
} from "../plan/hwaccel";
import type { Check } from "@skoop/contract";
import { attemptAsync, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "hwaccel";

export type HwaccelConfig = { mode: Mode; device?: string };

export type Detected = {
  active?: Hwaccel;
  // Candidates that were worth trying and did not open, best first.
  rejected: { candidate: Candidate; problem: string }[];
};

export type Accel = {
  detect(): RA<Detected>;
  test(): Promise<Check>;
};

const run = (cmd: string[]): RA<{ stderr: string; stdout: string; code: number }> =>
  attemptAsync(
    SCOPE,
    (async () => {
      const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 15_000 });
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { stdout, stderr, code };
    })(),
  );

const drmNodes = (): Promise<string[]> =>
  readdir("/dev/dri").then(
    (xs) => xs.filter((x) => x.startsWith("renderD")).map((x) => `/dev/dri/${x}`),
    () => [],
  );

// Each candidate in turn until one opens; every failure is kept with the
// reason, so doctor can say what to install rather than that it failed.
const tryAll = (
  xs: Candidate[],
  ffmpeg: string,
  platform: NodeJS.Platform,
  rejected: Detected["rejected"] = [],
): RA<Detected> => {
  const [c, ...rest] = xs;
  if (!c) return okAsync({ rejected });
  if (c.problem) return tryAll(rest, ffmpeg, platform, [...rejected, { candidate: c, problem: c.problem }]);
  return run([ffmpeg, ...probeArgs(c)]).andThen(({ stderr, code }) =>
    code === 0
      ? okAsync({ active: { kind: c.kind, device: c.device, driver: driverOf(stderr) }, rejected })
      : tryAll(rest, ffmpeg, platform, [...rejected, { candidate: c, problem: hint(c, stderr, platform) }]),
  );
};

// Detection is a fact about this machine and this config, and costs a few
// ffmpeg runs; every adapter set built from the same config shares one.
const memo = new Map<string, RA<Detected>>();

export const hwaccel = (cfg: HwaccelConfig, ffmpeg: string | undefined, platform = process.platform): Accel => {
  const key = `${ffmpeg}|${cfg.mode}|${cfg.device ?? ""}`;
  const detect = (): RA<Detected> => {
    if (cfg.mode === "off" || ffmpeg === undefined) return okAsync({ rejected: [] });
    const cached = memo.get(key);
    if (cached) return cached;
    const r = run([ffmpeg, "-hide_banner", "-hwaccels"])
      .andThen((hw) => run([ffmpeg, "-hide_banner", "-filters"]).map((f) => ({ hw: hw.stdout, f: f.stdout })))
      .andThen(({ hw, f }) =>
        attemptAsync(SCOPE, drmNodes()).andThen((nodes) =>
          tryAll(
            candidates({
              mode: cfg.mode,
              device: cfg.device,
              hwaccels: hwaccelNames(hw),
              filters: filterNames(f),
              platform,
              drmNodes: nodes,
            }),
            ffmpeg,
            platform,
          ),
        ),
      );
    memo.set(key, r);
    return r;
  };

  const test = (): Promise<Check> => {
    if (cfg.mode === "off") return Promise.resolve({ name: SCOPE, ok: true, detail: "off by config" });
    if (ffmpeg === undefined) return Promise.resolve({ name: SCOPE, ok: "warn", detail: "ffmpeg not found" });
    return detect().match(
      ({ active, rejected }): Check => {
        if (active)
          return {
            name: SCOPE,
            ok: true,
            detail: `${active.kind}${active.driver ? ` via ${active.driver}` : ""}${active.device ? ` on ${active.device}` : ""}`,
          };
        // Software still works, so never a failure; the detail says what
        // would have to change for the GPU to be used.
        return rejected.length
          ? { name: SCOPE, ok: "warn", detail: `software only — ${describeRejected(rejected)}` }
          : {
              name: SCOPE,
              ok: "warn",
              detail:
                cfg.mode === "auto"
                  ? "software only — ffmpeg was built without a hardware decoder for this platform"
                  : `software only — ffmpeg has no ${cfg.mode} support`,
            };
      },
      (f): Check => ({ name: SCOPE, ok: "warn", detail: `software only — ${f.message}` }),
    );
  };

  return { detect, test };
};
