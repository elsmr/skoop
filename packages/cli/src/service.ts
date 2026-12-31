import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { hookUrl, localUrl, replaceFile } from "@skoop/core";
import { Health } from "@skoop/contract";
import * as v from "valibot";
import { CLAIM_MSG, claimBanner } from "./claim";
import { format, parseLogfmt } from "./log";
import { type Command, type Ctx, EXIT } from "./main";
import { ago, c, color, local, mark } from "./style";
import { attemptAsync, err, errAsync, fail, fromSafe, ok, okAsync, type R, type RA } from "@skoop/std/result";

// The compiled binary is what the service must point at; under `bun src/…`
// there is nothing stable to register.
const binary = (): R<string> => {
  if (process.execPath.endsWith("/bun"))
    return err(fail("service", "run from the compiled binary (dist/skoop), not `bun src/main.ts`"));
  return ok(process.execPath);
};

// The daemon must resolve the same dirs as the CLI that installed it.
const dirVars = (): [string, string][] =>
  ["SKOOP_HOME", "SKOOP_CONFIG_DIR", "SKOOP_DATA_DIR"].flatMap((k): [string, string][] => {
    const value = process.env[k];
    return value ? [[k, value]] : [];
  });

// `running` exits 0 while the service manager has the daemon up.
type Unit = {
  file: string;
  body: string;
  install: string[][];
  uninstall: string[][];
  running: string[];
  logs: string[];
};

const systemd = (bin: string, args: string[]): Unit => {
  const file = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "systemd", "user", "skoop.service");
  const env = dirVars()
    .map(([k, value]) => `Environment=${k}=${value}\n`)
    .join("");
  return {
    file,
    body: `[Unit]
Description=Skoop — torrent to media library pipeline
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
${env}ExecStart=${[bin, "daemon", ...args].join(" ")}
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
`,
    install: [
      ["systemctl", "--user", "daemon-reload"],
      ["systemctl", "--user", "enable", "skoop.service"],
      // Not `enable --now`: a rewritten unit or rebuilt binary must replace the running one.
      ["systemctl", "--user", "restart", "skoop.service"],
    ],
    uninstall: [
      ["systemctl", "--user", "disable", "--now", "skoop.service"],
      ["systemctl", "--user", "daemon-reload"],
    ],
    running: ["systemctl", "--user", "is-active", "--quiet", "skoop.service"],
    logs: ["journalctl", "--user", "-u", "skoop.service", "-n", "100", "-f"],
  };
};

// `args` ride along on the daemon command line: `service install --verbose`
// gives a debug-level service.
const unitFor = (bin: string, args: string[] = []): R<Unit> =>
  process.platform === "linux"
    ? ok(systemd(bin, args))
    : err(fail("service", `no service manager support for ${process.platform}; run \`skoop daemon\` yourself`));

const inContainer = () => Bun.file("/.dockerenv").exists();

// The first failure that is not tolerated is reported with its command.
const runAll = (cmds: string[][], tolerate?: RegExp): RA<void> =>
  cmds.reduce<RA<void>>(
    (acc, cmd) =>
      acc.andThen(() =>
        attemptAsync("service", Bun.$`${cmd}`.quiet().nothrow()).andThen((out) =>
          out.exitCode === 0 || tolerate?.test(cmd.join(" "))
            ? okAsync(undefined)
            : errAsync(fail("service", `${cmd.join(" ")}: ${out.stderr.toString().trim() || `exit ${out.exitCode}`}`)),
        ),
      ),
    okAsync(undefined),
  );

export const health = (ctx: Ctx): RA<Health | undefined> =>
  attemptAsync(
    "service",
    fetch(`${localUrl(ctx.config.daemon.listen)}/health`, {
      headers: { "User-Agent": "skoop/0.1 (service)" },
      signal: AbortSignal.timeout(2000),
    }),
  )
    .andThen((res) =>
      res.ok
        ? attemptAsync(
            "service",
            res.json().then((j: unknown) => (v.is(Health, j) ? j : undefined)),
          )
        : okAsync(undefined),
    )
    .orElse(() => okAsync(undefined));

// systemd user services stop with the last session unless linger is on.
// Read-only: we print the command, never run it.
export const lingerHint = (): RA<string | undefined> =>
  process.platform !== "linux"
    ? okAsync(undefined)
    : attemptAsync("service", Bun.$`loginctl show-user ${process.env.USER ?? ""} -p Linger --value`.quiet().nothrow())
        .map((out) =>
          out.exitCode === 0 && out.stdout.toString().trim() === "no"
            ? `stops at logout: run  loginctl enable-linger ${process.env.USER ?? ""}`
            : undefined,
        )
        .orElse(() => okAsync(undefined));

export const describeHealth = (h: Health | undefined, listen: string) =>
  h
    ? [
        `${mark.ok} daemon pid ${h.pid} on ${listen}, up since ${local(h.startedAt)}`,
        `  last pass  ${h.lastPass ? `${ago(h.lastPass.at)} (${h.lastPass.reason}, ${h.lastPass.active} active)` : c.dim("none yet")}`,
        `  last hook  ${h.lastHook ? `${ago(h.lastHook.at)} ${h.lastHook.client} ${h.lastHook.torrent} ${h.lastHook.event}${h.lastHook.download ? ` → download ${h.lastHook.download}` : ""}` : c.dim(`none (${h.hooks} received)`)}`,
        `  watching   ${h.watching.length ? h.watching.join(", ") : c.dim("nothing")}`,
      ].join("\n")
    : `${mark.skip} daemon not reachable on ${listen} — ${c.dim("skoop daemon install")}`;

export const installService = (ctx: Ctx, print: boolean): RA<number> =>
  binary()
    .andThen((bin) => unitFor(bin, ctx.verbose ? ["--verbose"] : []))
    .asyncAndThen((unit) => {
      if (print) {
        console.log(`# ${unit.file}\n${unit.body}`);
        return okAsync(EXIT.ok);
      }
      return fromSafe(inContainer())
        .andThen((docker) =>
          docker
            ? errAsync(fail("service", "inside a container: make `skoop daemon` the entrypoint instead"))
            : okAsync(undefined),
        )
        .andThen(() => attemptAsync("service", replaceFile(unit.file, unit.body)))
        .andThen(() => runAll(unit.install))
        .andThen(() => fromSafe(new Promise<void>((r) => setTimeout(r, 1500))))
        .andThen(() => health(ctx))
        .map((h) => {
          console.log(`${mark.ok} wrote ${unit.file}`);
          console.log(describeHealth(h, ctx.config.daemon.listen));
          console.log(
            c.dim(`\nto keep it running after you log out:  loginctl enable-linger ${process.env.USER ?? ""}`),
          );
          console.log(c.dim(`hooks will call ${hookUrl(ctx.config)} — install them with: skoop daemon hooks`));
          return EXIT.ok;
        });
    });

const uninstallService = (): RA<number> =>
  binary()
    .andThen(unitFor)
    .asyncAndThen((unit) =>
      runAll(unit.uninstall, /disable/)
        .andThen(() => attemptAsync("service", rm(unit.file, { force: true })))
        .map(() => {
          console.log(`${mark.ok} removed ${unit.file}`);
          return EXIT.ok;
        }),
    );

const exits0 = (cmd: string[]) =>
  attemptAsync("service", Bun.$`${cmd}`.quiet().nothrow())
    .map((out) => out.exitCode === 0)
    .orElse(() => okAsync(false));
const logSource = (): RA<string[]> =>
  binary()
    .andThen(unitFor)
    .asyncAndThen((u) => exits0(u.running).map((up) => (up ? u.logs : undefined)))
    .andThen((cmd) =>
      cmd
        ? okAsync(cmd)
        : errAsync(fail("service", "no running skoop service (in Docker: docker logs -f <container>)")),
    );

// The stored lines are logfmt; on a terminal they are rendered the way the
// daemon itself would have on one. Piped, or not logfmt: passed through.
// Spawned, not Bun.$: the shell's lines() waits for the process to end, and
// this one follows.
const followLogs = (): RA<number> =>
  logSource().andThen((cmd) =>
    attemptAsync(
      "service",
      (async () => {
        const proc = Bun.spawn(["sh", "-c", 'exec "$@" 2>&1', "sh", ...cmd], { stdout: "pipe", stderr: "inherit" });
        const render = (line: string) => {
          const rec = color ? parseLogfmt(line) : undefined;
          if (!rec) return console.log(line);
          const { code, url } = rec.fields;
          if (rec.msg === CLAIM_MSG && typeof code === "string" && typeof url === "string")
            return process.stdout.write(claimBanner(code, url));
          console.log(format.pretty(rec.level, rec.msg, rec.fields, rec.at));
        };
        const rest = { buf: "" };
        for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
          const lines = (rest.buf + chunk).split("\n");
          rest.buf = lines.pop() ?? "";
          lines.forEach(render);
        }
        if (rest.buf) render(rest.buf);
        return await proc.exited;
      })(),
    ),
  );

export const install: Command = {
  name: "install",
  summary: "register the daemon as a systemd user service and start it",
  description:
    "Writes a user-level unit (~/.config/systemd/user) pointing at this binary and starts it. Nothing outside your home is touched and no privileges are needed. Run it again after an upgrade to restart on the new binary.",
  options: {
    print: { type: "boolean", default: false, description: "print the unit file instead of installing it" },
  },
  examples: ["skoop daemon install", "skoop daemon install --print"],
  run: (ctx) => installService(ctx, ctx.flags.print === true),
};

export const uninstall: Command = {
  name: "uninstall",
  summary: "stop the service and remove its unit",
  run: uninstallService,
};

export const logs: Command = {
  name: "logs",
  summary: "follow the daemon service's log",
  run: followLogs,
};
