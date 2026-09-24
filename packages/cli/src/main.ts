#!/usr/bin/env bun
import { type ParseArgsConfig, type ParseArgsOptionDescriptor, parseArgs } from "node:util";
import {
  attempt,
  boot,
  type Config,
  configureLog,
  daemonClient,
  type Db,
  describe,
  err,
  errAsync,
  type Failure,
  inSpan,
  loadConfig,
  log,
  ok,
  okAsync,
  openDb,
  parseConfig,
  paths,
  type R,
  type RA,
} from "@skoop/core";
import * as v from "valibot";
import { version as VERSION } from "../package.json";
import { terminal } from "./log";
import { startTelemetry, type Telemetry } from "./telemetry";

export type Flags = Record<string, string | boolean | (string | boolean)[] | undefined>;

// Only `type: "string"` options are read this way; a boolean or repeated
// flag under that name is a programming error and reads as unset.
export const flag = (ctx: Ctx, name: string): string | undefined => {
  const val = ctx.flags[name];
  return typeof val === "string" ? val : undefined;
};

export type Ctx = {
  config: Config;
  db: Db;
  json: boolean;
  verbose: boolean;
  positionals: string[];
  flags: Flags;
};

export const pipelineOf = (ctx: Ctx) => boot(ctx.config, ctx.db).pipeline;

// Grabs happen in the daemon, where the pipeline serialises them with every
// hook, timer and web request; a second pipeline here would race it. Without
// a daemon nothing would ever import what was grabbed, so none is an error.
export const toDaemon = <T>(
  ctx: Ctx,
  scope: string,
  path: string,
  schema: v.GenericSchema<unknown, T>,
  body: unknown,
) => {
  const listen = ctx.config.daemon.listen;
  return daemonClient(
    scope,
    listen,
    paths.cliSecret,
    `daemon at ${listen} not reachable; start it with skoop daemon, or register it with skoop daemon install`,
  ).call(path, schema, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
};

export const print = (json: boolean, value: unknown, text: () => string) =>
  console.log(json ? JSON.stringify(value, null, 2) : text());

export type Option = {
  type: "string" | "boolean";
  short?: string;
  description: string;
  default?: string | boolean;
  multiple?: boolean;
};

export type Command = {
  name: string;
  summary: string;
  description?: string;
  args?: string;
  options?: Record<string, Option>;
  examples?: string[];
  needsConfig?: boolean;
  // Long-running: logs every info line to stdout, like any service. Other
  // commands talk to a person and log only with --verbose, to stderr.
  service?: boolean;
  // Runs before the config is read when none exists yet (the daemon writes
  // defaults so a fresh container does not crash-loop).
  bootstrap?: () => RA<void>;
  // One level deep: `skoop daemon install`. The parent's run, when it has
  // one, takes every line that names none of them.
  subcommands?: Command[];
  run?(ctx: Ctx): RA<number>;
};

// 0 ok · 1 failure · 2 usage · 3 a choice is needed (candidates printed)
export const EXIT = { ok: 0, failure: 1, usage: 2, choice: 3 } as const;

// Exit code rides in `cause`; main() reads it back via exitCode().
export const usage = (message: string, code: number = EXIT.usage): Failure => ({
  scope: "usage",
  message,
  cause: code,
});

const globalOptions: Record<string, Option> = {
  config: { type: "string", description: "config file (default: XDG or $SKOOP_HOME)" },
  json: { type: "boolean", default: false, description: "machine-readable output" },
  verbose: { type: "boolean", short: "v", default: false, description: "debug logging to stderr" },
  help: { type: "boolean", short: "h", default: false, description: "show help" },
};

const optionLines = (opts: Record<string, Option>) =>
  Object.entries(opts).map(([name, o]) => {
    const syntax = `--${name}${o.short ? `, -${o.short}` : ""}${o.type === "string" ? " <value>" : ""}`;
    return `  ${syntax.padEnd(26)} ${o.description}${o.default !== undefined && o.default !== false ? ` [${o.default}]` : ""}`;
  });

const globalLine = `global: ${Object.entries(globalOptions)
  .map(([name, o]) => `--${name}${o.short ? `, -${o.short}` : ""}`)
  .join(" · ")}  (skoop --help says what they do)`;

const table = (rows: [string, string][], width: number) => rows.map(([n, s]) => `  ${n.padEnd(width)}  ${s}`);

export const commandHelp = (c: Command) =>
  [
    ...[
      ...(c.run ? [`skoop ${c.name}${c.args ? ` ${c.args}` : ""} [options]`] : []),
      ...(c.subcommands ? [`skoop ${c.name} <command> [options]`] : []),
    ].map((line, i) => `${i === 0 ? "usage:" : "      "} ${line}`),
    "",
    c.description ?? c.summary,
    ...(c.subcommands
      ? [
          "",
          "commands:",
          ...table(
            c.subcommands.map((s) => [s.name, s.summary]),
            Math.max(...c.subcommands.map((s) => s.name.length)),
          ),
        ]
      : []),
    ...(c.options ? ["", "options:", ...optionLines(c.options)] : []),
    ...(c.examples ? ["", "examples:", ...c.examples.map((e) => `  ${e}`)] : []),
    "",
    globalLine,
  ].join("\n");

export const overview = (commands: Command[]) => {
  const width = Math.max(...commands.map((c) => c.name.length));
  return [
    "usage: skoop <command> [options]",
    "",
    ...table(
      commands.map((c) => [c.name, c.summary]),
      width,
    ),
    "",
    "global:",
    ...optionLines(globalOptions),
    "",
    `run 'skoop <command> --help' for details, 'skoop help --json' for the full command tree`,
    `exit codes: ${Object.entries(EXIT)
      .map(([k, v]) => `${v} ${k}`)
      .join(" · ")}`,
  ].join("\n");
};

export const helpJson = (commands: Command[]) =>
  JSON.stringify(
    {
      exitCodes: EXIT,
      globalOptions,
      commands: commands.map(({ run: _, ...c }) => c),
    },
    null,
    2,
  );

type Parsed = { values: Flags; positionals: string[] };

// parseArgs validates every key it finds, so `short: undefined` is rejected;
// absent keys must stay absent.
const toParseArgsOption = (o: Option): ParseArgsOptionDescriptor => ({
  type: o.type,
  ...(o.short === undefined ? {} : { short: o.short }),
  ...(o.default === undefined ? {} : { default: o.default }),
  ...(o.multiple === undefined ? {} : { multiple: o.multiple }),
});

const parse = (cmd: Command, args: string[]): R<Parsed> => {
  const config: ParseArgsConfig = {
    args,
    options: Object.fromEntries(
      Object.entries({ ...globalOptions, ...cmd.options }).map(([k, o]) => [k, toParseArgsOption(o)]),
    ),
    allowPositionals: true,
    strict: true,
  };
  return attempt("usage", () => parseArgs(config)).map(({ values, positionals }) => ({ values, positionals }));
};

const buildCtx = (config: Config, db: Db, p: Parsed): Ctx => ({
  config,
  db,
  json: p.values.json === true,
  verbose: p.values.verbose === true,
  positionals: p.positionals,
  flags: p.values,
});

// Commands that run before a config exists (init) still get a Ctx; the
// schema defaults stand in for a file.
const loadFor = (cmd: Command, p: Parsed): RA<Config> => {
  const file = typeof p.values.config === "string" ? p.values.config : paths.configFile;
  if (cmd.needsConfig === false)
    return okAsync(undefined).andThen(() => parseConfig({ library: { movies: "", series: "" } }));
  const ready = cmd.bootstrap && file === paths.configFile ? cmd.bootstrap() : okAsync(undefined);
  return ready.andThen(() => loadConfig(file));
};

// --verbose is debug for anyone. A service then follows daemon.log_level once
// the config is read (info until then); a command logs only when -v asks.
const logTo = (cmd: Command, p: Parsed, telemetry: Telemetry) => {
  const verbose = p.values.verbose === true;
  const screen = cmd.service ? [terminal()] : verbose ? [terminal(undefined, "stderr")] : [];
  configureLog({ level: verbose ? "debug" : "info", sinks: [...screen, ...(telemetry.sink ? [telemetry.sink] : [])] });
};

type Run = NonNullable<Command["run"]>;

// What a parsed line asks for: help, a usage error, or the command's run.
const decide = (cmd: Command, p: Parsed): R<Run> => {
  const [stray] = p.positionals;
  if (p.values.help === true || (!cmd.run && stray === undefined)) return err(usage(commandHelp(cmd), EXIT.ok));
  if (cmd.subcommands && !cmd.args && stray !== undefined)
    return err(usage(`unknown command 'skoop ${cmd.name} ${stray}'\n\n${commandHelp(cmd)}`));
  return cmd.run ? ok(cmd.run) : err(usage(commandHelp(cmd)));
};

const named = (cs: Command[], name: string | undefined) => cs.find((c) => c.name === name);

// A subcommand comes back named in full, so help, spans and logs say `daemon install`.
export const resolve = (commands: Command[], argv: string[]): { cmd: Command; rest: string[] } | undefined => {
  const [name, ...rest] = argv;
  const cmd = named(commands, name);
  const sub = cmd?.subcommands && named(cmd.subcommands, rest[0]);
  if (cmd && sub) return { cmd: { ...sub, name: `${cmd.name} ${sub.name}` }, rest: rest.slice(1) };
  return cmd && { cmd, rest };
};

const execute = (cmd: Command, go: Run, p: Parsed): RA<number> =>
  loadFor(cmd, p)
    .andThen((config) => openDb(paths.db).map((db) => ({ config, db })))
    .andTee(({ config }) => {
      if (cmd.service && p.values.verbose !== true) configureLog({ level: config.daemon.log_level });
    })
    .andThen(({ config, db }) =>
      // One trace per command, so everything `skoop download` did hangs together; the
      // daemon is the exception, its requests and passes are traces of their own.
      (cmd.service
        ? go(buildCtx(config, db, p))
        : inSpan(`skoop ${cmd.name}`, {}, () =>
            // The terminal gets it from main(); this is the line an operator finds later.
            go(buildCtx(config, db, p)).orTee(
              (f) => f.scope !== "usage" && log.with({ command: cmd.name }).failure(f, "error"),
            ),
          )
      )
        .andTee(() => db.$client.close())
        .orTee(() => db.$client.close()),
    );

export const run = (
  commands: Command[],
  argv: string[],
  telemetry: Telemetry = { shutdown: async () => {} },
): RA<number> => {
  const [name, ...rest] = argv;
  if (!name || name === "help" || name === "--help" || name === "-h")
    return errAsync(usage(rest.includes("--json") ? helpJson(commands) : overview(commands), EXIT.ok));
  if (name === "--version" || name === "-V" || name === "version") return errAsync(usage(VERSION, EXIT.ok));
  const found = resolve(commands, argv);
  if (!found) return errAsync(usage(`unknown command '${name}'\n\n${overview(commands)}`));
  const { cmd } = found;
  return parse(cmd, found.rest)
    .mapErr((f) => usage(`${f.message}\n\n${commandHelp(cmd)}`))
    .andThen((p) => decide(cmd, p).map((go) => ({ p, go })))
    .andTee(({ p }) => logTo(cmd, p, telemetry))
    .asyncAndThen(({ p, go }) => execute(cmd, go, p));
};

const exitCode = (f: Failure) => (typeof f.cause === "number" && f.scope === "usage" ? f.cause : EXIT.failure);

if (import.meta.main) {
  const { commands } = await import("./commands");
  // The daemon is `skoop`; a command is `skoop-cli`, so its calls into the daemon read as one service calling another.
  const service = resolve(commands, Bun.argv.slice(2))?.cmd.service;
  const telemetry = startTelemetry({ name: service ? "skoop" : "skoop-cli", version: VERSION });
  const exit = (code: number) => void telemetry.shutdown().then(() => process.exit(code));
  // Whatever escaped a Result is a bug; one structured line says where, then the process goes.
  const crash = (kind: string) => (e: unknown) => {
    log.error(kind, {
      err: e instanceof Error ? e.message : String(e),
      stack: e instanceof Error ? e.stack : undefined,
    });
    if (!log.enabled("error")) console.error(e);
    exit(EXIT.failure);
  };
  process.on("uncaughtException", crash("uncaught exception"));
  process.on("unhandledRejection", crash("unhandled rejection"));
  run(commands, Bun.argv.slice(2), telemetry).match(exit, (f) => {
    const code = exitCode(f);
    (code === EXIT.ok ? console.log : console.error)(f.scope === "usage" ? f.message : describe(f));
    exit(code);
  });
}
