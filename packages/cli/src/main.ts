#!/usr/bin/env bun
import { type ParseArgsConfig, type ParseArgsOptionDescriptor, parseArgs } from "node:util";
import {
  attempt,
  boot,
  type Config,
  type Db,
  describe,
  err,
  errAsync,
  type Failure,
  loadConfig,
  ok,
  okAsync,
  openDb,
  parseConfig,
  paths,
  type R,
  type RA,
} from "@skoop/core";
import { version as VERSION } from "../package.json";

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

export const verboseLog = (ctx: Ctx) =>
  ctx.verbose ? (f: { scope: string; message: string }) => console.error(`  ! ${f.scope}: ${f.message}`) : undefined;

export const pipelineOf = (ctx: Ctx) => boot(ctx.config, ctx.db, verboseLog(ctx)).pipeline;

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
  aliases?: string[];
  summary: string;
  description?: string;
  args?: string;
  options?: Record<string, Option>;
  examples?: string[];
  needsConfig?: boolean;
  // Runs before the config is read when none exists yet (the daemon writes
  // defaults so a fresh container does not crash-loop).
  bootstrap?: () => RA<void>;
  run(ctx: Ctx): RA<number>;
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
  verbose: { type: "boolean", short: "v", default: false, description: "log every provider call" },
  help: { type: "boolean", short: "h", default: false, description: "show help" },
};

const optionLines = (opts: Record<string, Option>) =>
  Object.entries(opts).map(([name, o]) => {
    const syntax = `--${name}${o.short ? `, -${o.short}` : ""}${o.type === "string" ? " <value>" : ""}`;
    return `  ${syntax.padEnd(26)} ${o.description}${o.default !== undefined && o.default !== false ? ` [${o.default}]` : ""}`;
  });

export const commandHelp = (c: Command) =>
  [
    `usage: skoop ${c.name}${c.args ? ` ${c.args}` : ""} [options]`,
    "",
    c.description ?? c.summary,
    ...(c.options ? ["", "options:", ...optionLines(c.options)] : []),
    "",
    "global:",
    ...optionLines(globalOptions),
    ...(c.examples ? ["", "examples:", ...c.examples.map((e) => `  ${e}`)] : []),
  ].join("\n");

export const overview = (commands: Command[]) =>
  [
    "usage: skoop <command> [options]",
    "",
    ...commands.map((c) => `  ${c.name.padEnd(10)} ${c.summary}`),
    "",
    `run 'skoop <command> --help' for details, 'skoop help --json' for the full command tree`,
    `exit codes: ${Object.entries(EXIT)
      .map(([k, v]) => `${v} ${k}`)
      .join(" · ")}`,
  ].join("\n");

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
    return okAsync(undefined).andThen(() => parseConfig({ library: { movies: "", shows: "" } }));
  const ready = cmd.bootstrap && file === paths.configFile ? cmd.bootstrap() : okAsync(undefined);
  return ready.andThen(() => loadConfig(file));
};

const execute = (cmd: Command, p: Parsed): RA<number> =>
  loadFor(cmd, p)
    .andThen((config) => openDb(paths.db).map((db) => ({ config, db })))
    .andThen(({ config, db }) =>
      cmd
        .run(buildCtx(config, db, p))
        .andTee(() => db.$client.close())
        .orTee(() => db.$client.close()),
    );

export const run = (commands: Command[], argv: string[]): RA<number> => {
  const [name, ...rest] = argv;
  if (!name || name === "help" || name === "--help" || name === "-h")
    return errAsync(usage(rest.includes("--json") ? helpJson(commands) : overview(commands), EXIT.ok));
  if (name === "--version" || name === "-V" || name === "version") return errAsync(usage(VERSION, EXIT.ok));
  const cmd = commands.find((c) => c.name === name || c.aliases?.includes(name));
  if (!cmd) return errAsync(usage(`unknown command '${name}'\n\n${overview(commands)}`));
  return parse(cmd, rest)
    .mapErr((f) => usage(`${f.message}\n\n${commandHelp(cmd)}`))
    .andThen((p): R<Parsed> => (p.values.help ? err(usage(commandHelp(cmd), EXIT.ok)) : ok(p)))
    .asyncAndThen((p) => execute(cmd, p));
};

const exitCode = (f: Failure) => (typeof f.cause === "number" && f.scope === "usage" ? f.cause : EXIT.failure);

if (import.meta.main) {
  const { commands } = await import("./commands");
  run(commands, Bun.argv.slice(2)).match(
    (code) => process.exit(code),
    (f) => {
      const code = exitCode(f);
      (code === EXIT.ok ? console.log : console.error)(f.scope === "usage" ? f.message : describe(f));
      process.exit(code);
    },
  );
}
