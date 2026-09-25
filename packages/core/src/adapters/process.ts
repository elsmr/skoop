import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { log } from "../log";
import { inSpan, recordProcess, seconds } from "../telemetry";
import { attempt, attemptAsync, type RA } from "@skoop/std/result";

export type Ran = { out: Uint8Array; stderr: string; code: number };

// An external binary run to completion, output collected. A non-zero exit is
// the caller's to judge (ffprobe on a bad file is data, not an outage), so it
// is only noted here.
export const run = (scope: string, cmd: string[], timeoutMs?: number): RA<Ran> => {
  const exe = basename(cmd[0] ?? "?");
  // `nice -n 10 ffmpeg …` is an ffmpeg run.
  const bin = exe === "nice" ? basename(cmd[3] ?? exe) : exe;
  return inSpan(bin, { attributes: { "process.executable.name": bin, "skoop.scope": scope } }, (span) => {
    const start = performance.now();
    log.debug("spawn", { scope, cmd });
    return attemptAsync(
      scope,
      (async (): Promise<Ran> => {
        const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: timeoutMs });
        const [out, stderr, code] = await Promise.all([
          new Response(proc.stdout).bytes(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        recordProcess(span, bin, code, seconds(start), proc.resourceUsage());
        return { out, stderr, code };
      })(),
    ).andTee(({ code, stderr }) => {
      if (code !== 0)
        log.debug("spawn.exit", { scope, bin, code, stderr: stderr.trim().split("\n").slice(-3).join(" | ") });
    });
  });
};

// Only a cgroup that is skoop's alone: a container's own (`/`) or the unit
// `skoop daemon install` writes. Started from a terminal, skoop shares the
// session's cgroup and its totals would count the shell and everything else.
export const ownCgroup = (procSelfCgroup: string): string | undefined => {
  const path = /^0::(\/\S*)$/m.exec(procSelfCgroup)?.[1];
  return path === "/" || path?.endsWith("/skoop.service") ? path : undefined;
};

export const statValue = (stat: string, key: string): number | undefined => {
  const v = new RegExp(`^${key} (\\d+)$`, "m").exec(stat)?.[1];
  return v === undefined ? undefined : Number(v);
};

// RssAnon from /proc/<pid>/status, in bytes.
export const rssAnon = (status: string): number | undefined => {
  const kb = /^RssAnon:\s+(\d+) kB$/m.exec(status)?.[1];
  return kb === undefined ? undefined : Number(kb) * 1024;
};

export type CgroupUsage = { cpuSeconds: number; memoryBytes: number; daemonMemoryBytes: number };

// skoop and every child it spawned, from cgroup v2; undefined off Linux or
// when the cgroup is shared. Memory is `anon` for both the cgroup and the
// daemon: file pages (streamed media, the binary itself) are charged to whichever
// cgroup touched them first, so RSS against the cgroup's total is meaningless.
export const cgroupUsage = (): (() => CgroupUsage | undefined) | undefined => {
  const path = attempt("cgroup", () => readFileSync("/proc/self/cgroup", "utf8"))
    .map(ownCgroup)
    .unwrapOr(undefined);
  if (path === undefined) return undefined;
  const dir = `/sys/fs/cgroup${path === "/" ? "" : path}`;
  return () =>
    attempt("cgroup", () =>
      [`${dir}/cpu.stat`, `${dir}/memory.stat`, "/proc/self/status"].map((f) => readFileSync(f, "utf8")),
    )
      .map(([cpu = "", memory = "", status = ""]) => {
        const usec = statValue(cpu, "usage_usec");
        const anon = statValue(memory, "anon");
        const own = rssAnon(status);
        return usec === undefined || anon === undefined || own === undefined
          ? undefined
          : { cpuSeconds: usec / 1e6, memoryBytes: anon, daemonMemoryBytes: own };
      })
      .unwrapOr(undefined);
};
