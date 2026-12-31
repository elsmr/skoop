#!/usr/bin/env bun
import { type ParseArgsConfig, type ParseArgsOptionDescriptor, parseArgs } from "node:util";
import {
  boot,
  type Config,
  configureLog,
  daemonClient,
  type Db,
  inSpan,
  loadSources,
  log,
  openDb,
  openSettings,
  localUrl,
  paths,
  type Settings,
  type Sources,
} from "@skoop/core";
import * as v from "valibot";
import { version as VERSION } from "../package.json";
import { terminal } from "./log";
import { startTelemetry, type Telemetry } from "./telemetry";
import {
  attempt,
  describe,
  err,
  errAsync,
  type Failure,
  fromSafe,
  ok,
  okAsync,
  type R,
  type RA,
} from "@skoop/std/result";

export type Flags = Record<string, string | boolean | (string | boolean)[] | undefined>;

// Only `type: "string"` options are read this way; a boolean or repeated
// flag under that name is a programming error and reads as unset.
export const flag = (ctx: Ctx, name: string): string | undefined => {
  const val = ctx.flags[name];
  return typeof val === "string" ? val : undefined;
};

export type Ctx = {
  config: Config;
  settings: Settings;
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
const daemonOf = (ctx: Ctx, scope: string) =>
  daemonClient(
    scope,
    localUrl(ctx.config.daemon.listen),
    paths.cliSecret,
    `daemon at ${ctx.config.daemon.listen} not reachable; start it with skoop daemon, or register it with skoop daemon install`,
  );

export const toDaemon = <T>(
  ctx: Ctx,
  scope: string,
  path: string,
  schema: v.GenericSchema<unknown, T>,
  body: unknown,
) =>
  daemonOf(ctx, scope).call(path, schema, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export const fromDaemon = <T>(ctx: Ctx, scope: string, path: string, schema: v.GenericSchema<unknown, T>) =>
  daemonOf(ctx, scope).call(path, schema);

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

// 0 ok · 1 failure · 2 usage · 3 a choice is needed (candidates printed) ·
// 4 the daemon's listen address is taken (the desktop app then tries another port:
// TAKEN in packages/desktop/src/server.rs)
export const EXIT = { ok: 0, failure: 1, usage: 2, choice: 3, taken: 4 } as const;

// Exit code rides in `cause`; main() reads it back via exitCode().
export const usage = (message: string, code: number = EXIT.usage): Failure => ({
  scope: "usage",
  message,
  cause: code,
});

const globalOptions: Record<string, Option> = {
  config: {
    type: "string",
    description: "config file (default: the platform config dir, $SKOOP_CONFIG_DIR or $SKOOP_HOME)",
  },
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

const buildCtx = (settings: Settings, db: Db, p: Parsed): Ctx => ({
  config: settings.config,
  settings,
  db,
  json: p.values.json === true,
  verbose: p.values.verbose === true,
  positionals: p.positionals,
  flags: p.values,
});

// Commands that run before a config exists (init) still get a Ctx; the
// schema defaults stand in for a file.
const loadFor = (cmd: Command, p: Parsed): RA<Sources> => {
  const file = typeof p.values.config === "string" ? p.values.config : paths.configFile;
  if (cmd.needsConfig === false) return okAsync({ path: file, file: { library: { movies: "", series: "" } }, env: {} });
  const ready = cmd.bootstrap && file === paths.configFile ? cmd.bootstrap() : okAsync(undefined);
  return ready.andThen(() => loadSources(file));
};

// --verbose is debug for anyone. A service then follows daemon.log_level once
// the config is read (info until then); a command logs only when -v asks.
const logTo = (cmd: Command, p: Parsed, telemetry: Telemetry) => {
  const verbose = p.values.verbose === true;
  const screen = cmd.service ? [terminal()] : verbose ? [terminal(undefined, "stderr")] : [];
  configureLog({ level: verbose ? "debug" : "info", sinks: [...screen, ...(telemetry.sink ? [telemetry.sink] : [])] });
};

type Run = NonNullable<Command["run"]>;

// Words people type for a command's name.
const MEANT: Record<string, string> = {
  list: "ls",
  remove: "rm",
  delete: "rm",
  del: "rm",
  info: "show",
  view: "show",
  get: "download",
  add: "download",
};

const distance = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (const [i, ca] of [...a].entries()) {
    const prev = [...row];
    row[0] = i + 1;
    for (const [j, cb] of [...b].entries())
      row[j + 1] = Math.min((prev[j + 1] ?? 0) + 1, (row[j] ?? 0) + 1, (prev[j] ?? 0) + (ca === cb ? 0 : 1));
  }
  return row[b.length] ?? 0;
};

// The command a mistyped word most likely meant: a known synonym, or with
// `nearMiss` a name a letter or two off. Not near misses where the word may be
// a title: `follow chuck` is a series, not `follow check`.
export const meant = (word: string, names: string[], nearMiss: boolean): string | undefined => {
  const w = word.toLowerCase();
  const synonym = MEANT[w];
  if (synonym !== undefined && names.includes(synonym)) return synonym;
  if (!nearMiss || w.length < 3) return undefined;
  return names.find((n) => distance(w, n) <= (n.length > 4 ? 2 : 1));
};

// With a hint, the hint is the answer; without one, the help is.
const unknown = (line: string, hint: string | undefined, help: string, titled = false) =>
  usage(
    hint === undefined
      ? `unknown command 'skoop ${line}'\n\n${help}`
      : `unknown command 'skoop ${line}': did you mean 'skoop ${hint}'?${titled ? ` For a title called "${line.split(" ").at(-1)}", add its year or pass its IMDb id.` : ""}`,
  );

// What a parsed line asks for: help, a usage error, or the command's run.
const decide = (cmd: Command, p: Parsed): R<Run> => {
  const [stray] = p.positionals;
  if (p.values.help === true || (!cmd.run && stray === undefined)) return err(usage(commandHelp(cmd), EXIT.ok));
  const subs = (cmd.subcommands ?? []).map((s) => s.name);
  if (stray !== undefined && subs.length && !cmd.args) {
    const hint = meant(stray, subs, true);
    return err(unknown(`${cmd.name} ${stray}`, hint && `${cmd.name} ${hint}`, commandHelp(cmd)));
  }
  const hint = stray !== undefined && p.positionals.length === 1 ? meant(stray, subs, false) : undefined;
  if (hint) return err(unknown(`${cmd.name} ${stray}`, `${cmd.name} ${hint}`, commandHelp(cmd), true));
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
    .andThen((sources) =>
      openDb(paths.db).andThen((db) => openSettings(sources, db).map((settings) => ({ settings, db }))),
    )
    .andTee(({ settings }) => {
      if (cmd.service && p.values.verbose !== true) configureLog({ level: settings.config.daemon.log_level });
    })
    .andThen(({ settings, db }) =>
      // One trace per command, so everything `skoop download` did hangs together; the
      // daemon is the exception, its requests and passes are traces of their own.
      (cmd.service
        ? go(buildCtx(settings, db, p))
        : inSpan(`skoop ${cmd.name}`, {}, () =>
            // The terminal gets it from main(); this is the line an operator finds later.
            go(buildCtx(settings, db, p)).orTee(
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
  if (!found)
    return errAsync(
      unknown(
        name,
        meant(
          name,
          commands.map((c) => c.name),
          true,
        ),
        overview(commands),
      ),
    );
  const { cmd } = found;
  return parse(cmd, found.rest)
    .mapErr((f) => usage(`${f.message}\n\n${commandHelp(cmd)}`))
    .andThen((p) => decide(cmd, p).map((go) => ({ p, go })))
    .andTee(({ p }) => logTo(cmd, p, telemetry))
    .asyncAndThen(({ p, go }) => execute(cmd, go, p));
};

const exitCode = (f: Failure) =>
  typeof f.cause === "number" && (f.scope === "usage" || f.scope === "daemon") ? f.cause : EXIT.failure;

if (import.meta.main) {
  const { commands } = await import("./commands");
  // The daemon is `skoop`; a command is `skoop-cli`, so its calls into the daemon read as one service calling another.
  const service = resolve(commands, Bun.argv.slice(2))?.cmd.service;
  const telemetry = startTelemetry({ name: service ? "skoop" : "skoop-cli", version: VERSION });
  const exit = (code: number) => void fromSafe(telemetry.shutdown()).map(() => process.exit(code));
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
  // On Windows, Bun can let the process end with code 0 while a native addon's
  // promise is still pending (rqbit starting its session on a first run). Every
  // way out goes through exit(), so this timer never keeps a finished command up.
  setInterval(() => {}, 2 ** 31 - 1);
  void run(commands, Bun.argv.slice(2), telemetry)
    .map(exit)
    .mapErr((f) => {
      const code = exitCode(f);
      (code === EXIT.ok ? console.log : console.error)(f.scope === "usage" ? f.message : describe(f));
      exit(code);
    });
}
