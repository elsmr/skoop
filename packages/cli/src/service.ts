import { realpathSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { attemptAsync, err, errAsync, fail, fromSafe, hookUrl, ok, okAsync, type R, type RA } from "@skoop/core";
import type { Health } from "@skoop/api";
import { CLAIM_MSG, claimBanner, claimHint } from "./claim";
import { format, parseLogfmt } from "./log";
import { type Command, type Ctx, EXIT, usage } from "./main";
import { ago, c, color, local, mark } from "./style";

const LABEL = "dev.elsmr.skoop";

// The compiled binary is what the service must point at; under `bun src/…`
// there is nothing stable to register. A Homebrew install already has a unit
// (the formula's `service` block); a second one here would fight it.
const binary = (): R<string> => {
  if (process.execPath.endsWith("/bun"))
    return err(fail("service", "run from the compiled binary (dist/skoop), not `bun src/main.ts`"));
  if (realpathSync(process.execPath).includes("/Cellar/skoop/"))
    return err(fail("service", "installed by Homebrew: use `brew services start skoop` (and `stop`, `info`)"));
  return ok(process.execPath);
};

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
  const env = process.env.SKOOP_HOME ? `Environment=SKOOP_HOME=${process.env.SKOOP_HOME}\n` : "";
  return {
    file,
    body: `[Unit]
Description=skoop — torrent to media library pipeline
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

const launchd = (bin: string, args: string[]): Unit => {
  const file = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
  const logDir = join(homedir(), "Library", "Logs", "skoop");
  const domain = `gui/${process.getuid?.() ?? 501}`;
  const env = process.env.SKOOP_HOME
    ? `  <key>EnvironmentVariables</key>\n  <dict><key>SKOOP_HOME</key><string>${process.env.SKOOP_HOME}</string></dict>\n`
    : "";
  return {
    file,
    body: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>${[bin, "daemon", ...args].map((a) => `<string>${a}</string>`).join("")}</array>
${env}  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>${logDir}/daemon.log</string>
  <key>StandardErrorPath</key><string>${logDir}/daemon.log</string>
</dict>
</plist>
`,
    install: [
      ["mkdir", "-p", logDir],
      ["launchctl", "bootout", `${domain}/${LABEL}`],
      ["launchctl", "bootstrap", domain, file],
      ["launchctl", "enable", `${domain}/${LABEL}`],
    ],
    uninstall: [["launchctl", "bootout", `${domain}/${LABEL}`]],
    running: ["launchctl", "print", `${domain}/${LABEL}`],
    logs: ["tail", "-n", "100", "-f", join(logDir, "daemon.log")],
  };
};

// `args` ride along on the daemon command line: `service install --verbose`
// gives a debug-level service.
const unitFor = (bin: string, args: string[] = []): R<Unit> =>
  process.platform === "linux"
    ? ok(systemd(bin, args))
    : process.platform === "darwin"
      ? ok(launchd(bin, args))
      : err(fail("service", `no service manager support for ${process.platform}; run \`skoop daemon\` yourself`));

const inContainer = () => Bun.file("/.dockerenv").exists();

// Failures of `bootout` before a first install are expected; everything else
// is reported with the command that failed.
const runAll = (cmds: string[][], tolerate = /bootout/): RA<void> =>
  cmds.reduce<RA<void>>(
    (acc, cmd) =>
      acc.andThen(() =>
        attemptAsync("service", Bun.$`${cmd}`.quiet().nothrow()).andThen((out) =>
          out.exitCode === 0 || tolerate.test(cmd.join(" "))
            ? okAsync(undefined)
            : errAsync(fail("service", `${cmd.join(" ")}: ${out.stderr.toString().trim() || `exit ${out.exitCode}`}`)),
        ),
      ),
    okAsync(undefined),
  );

export const health = (ctx: Ctx): RA<Health | undefined> =>
  attemptAsync(
    "service",
    fetch(`http://${ctx.config.daemon.listen}/health`, {
      headers: { "User-Agent": "skoop/0.1 (service)" },
      signal: AbortSignal.timeout(2000),
    }),
  )
    .andThen((res) =>
      res.ok
        ? attemptAsync(
            "service",
            res.json().then((h: Health) => h),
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
        `  last hook  ${h.lastHook ? `${ago(h.lastHook.at)} ${h.lastHook.client} ${h.lastHook.torrent} ${h.lastHook.event}${h.lastHook.job ? ` → job ${h.lastHook.job}` : ""}` : c.dim(`none (${h.hooks} received)`)}`,
        `  watching   ${h.watching.length ? h.watching.join(", ") : c.dim("nothing")}`,
      ].join("\n")
    : `${mark.skip} daemon not reachable on ${listen} — ${c.dim("skoop service install")}`;

const install = (ctx: Ctx, print: boolean): RA<number> =>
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
        .andThen(() => attemptAsync("service", mkdir(dirname(unit.file), { recursive: true })))
        .andThen(() => attemptAsync("service", Bun.write(unit.file, unit.body)))
        .andThen(() => runAll(unit.install))
        .andThen(() => fromSafe(new Promise<void>((r) => setTimeout(r, 1500))))
        .andThen(() => health(ctx))
        .map((h) => {
          console.log(`${mark.ok} wrote ${unit.file}`);
          console.log(describeHealth(h, ctx.config.daemon.listen));
          if (process.platform === "linux")
            console.log(
              c.dim(`\nto keep it running after you log out:  loginctl enable-linger ${process.env.USER ?? ""}`),
            );
          console.log(c.dim(`hooks will call ${hookUrl(ctx.config)} — install them with: skoop init --hooks`));
          return EXIT.ok;
        });
    });

const uninstall = (): RA<number> =>
  binary()
    .andThen(unitFor)
    .asyncAndThen((unit) =>
      runAll(unit.uninstall, /bootout|disable/)
        .andThen(() => attemptAsync("service", rm(unit.file, { force: true })))
        .map(() => {
          console.log(`${mark.ok} removed ${unit.file}`);
          return EXIT.ok;
        }),
    );

const status = (ctx: Ctx): RA<number> =>
  health(ctx).andThen((h) =>
    lingerHint().andThen((linger) =>
      claimHint(ctx).map((claim) => {
        console.log(
          ctx.json
            ? JSON.stringify({ health: h ?? null, linger }, null, 2)
            : [
                describeHealth(h, ctx.config.daemon.listen),
                linger ? `  ${c.yellow("!")} ${linger}` : "",
                claim ? `  ${claim}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
        );
        return h ? EXIT.ok : EXIT.failure;
      }),
    ),
  );

// Where the daemon's output goes: the service unit while it is running, else
// a container named skoop (the usual Docker setup on the same host). A unit
// file left behind by an earlier install must not win over a live container.
const exits0 = (cmd: string[]) =>
  attemptAsync("service", Bun.$`${cmd}`.quiet().nothrow())
    .map((out) => out.exitCode === 0)
    .orElse(() => okAsync(false));
const logSource = (): RA<string[]> => {
  const unit = binary()
    .andThen(unitFor)
    .asyncAndThen((u) => exits0(u.running).map((up) => (up ? u.logs : undefined)))
    .orElse(() => okAsync(undefined));
  const container = exits0(["docker", "container", "inspect", "skoop"]).map((up) =>
    up ? ["docker", "logs", "-n", "100", "-f", "skoop"] : undefined,
  );
  return unit
    .andThen((cmd) => (cmd ? okAsync(cmd) : container))
    .andThen((cmd) =>
      cmd ? okAsync(cmd) : errAsync(fail("service", "no running skoop service and no `skoop` container found")),
    );
};

// The stored lines are logfmt; on a terminal they are rendered the way the
// daemon itself would have on one. Piped, or not logfmt: passed through.
// Spawned, not Bun.$: the shell's lines() waits for the process to end, and
// this one follows.
const logs = (): RA<number> =>
  logSource().andThen((cmd) =>
    attemptAsync(
      "service",
      (async () => {
        // Warnings went to the daemon's stderr; docker keeps the split, so merge here.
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

export const service: Command = {
  name: "service",
  summary: "register the daemon with systemd (user) or launchd; status and logs",
  args: "install|uninstall|status|logs",
  description:
    "install writes a user-level unit (~/.config/systemd/user or ~/Library/LaunchAgents) pointing at this binary and starts it; nothing outside your home is touched and no privileges are needed. uninstall reverses exactly that. status asks the running daemon for its health; logs follows the service log.",
  options: {
    print: { type: "boolean", default: false, description: "print the unit file instead of installing it" },
  },
  examples: ["skoop service install", "skoop service status", "skoop service logs", "skoop service install --print"],
  run: (ctx) => {
    const [action] = ctx.positionals;
    switch (action) {
      case "install":
        return install(ctx, ctx.flags.print === true);
      case "uninstall":
        return uninstall();
      case "status":
        return status(ctx);
      case "logs":
        return logs();
      default:
        return errAsync(usage("usage: skoop service install|uninstall|status|logs", EXIT.usage));
    }
  },
};
