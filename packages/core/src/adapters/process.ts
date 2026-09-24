import { basename } from "node:path";
import { log } from "../log";
import { inSpan, instruments, seconds } from "../telemetry";
import { attemptAsync, type RA } from "@skoop/std/result";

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
        return { out, stderr, code };
      })(),
    ).andTee(({ code, stderr }) => {
      span.setAttribute("process.exit.code", code);
      instruments.process().record(seconds(start), { "process.executable.name": bin, "process.exit.code": code });
      if (code !== 0)
        log.debug("spawn.exit", { scope, bin, code, stderr: stderr.trim().split("\n").slice(-3).join(" | ") });
    });
  });
};
