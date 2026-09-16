import { c } from "./style";

export type Level = "debug" | "info" | "warn" | "error";
export type Fields = Record<string, unknown>;
export type Logger = Record<Level, (msg: string, fields?: Fields) => void>;

// logfmt quoting: bare when it is one safe token, JSON string otherwise.
const quote = (s: string) => (/^[\w./:@+-]+$/.test(s) ? s : JSON.stringify(s));

const value = (x: unknown): string | undefined => {
  if (x === undefined || x === null || x === "") return undefined;
  if (typeof x === "string") return quote(x);
  if (typeof x === "number" || typeof x === "boolean") return String(x);
  if (Array.isArray(x) && x.every((e) => typeof e === "string")) return quote(x.join(","));
  return quote(JSON.stringify(x));
};

const pairs = (fields: Fields) =>
  Object.entries(fields).flatMap(([k, x]) => {
    const s = value(x);
    return s === undefined ? [] : [[k, s] as const];
  });

// One line per record. On a terminal: local clock, coloured level, dim keys.
// Piped or under systemd/launchd: logfmt with a full timestamp, so
// `journalctl`, `grep job=8` and log shippers all read it unchanged.
const LEVEL_COLOR: Record<Level, (s: string) => string> = {
  debug: c.dim,
  info: c.cyan,
  warn: c.yellow,
  error: c.red,
};

const pretty = (level: Level, msg: string, fields: Fields) =>
  [
    c.dim(Temporal.Now.plainTimeISO().toString({ smallestUnit: "second" })),
    LEVEL_COLOR[level](level.toUpperCase().padEnd(5)),
    msg.padEnd(22),
    ...pairs(fields).map(([k, s]) => `${c.dim(`${k}=`)}${s}`),
  ].join(" ");

const logfmt = (level: Level, msg: string, fields: Fields) =>
  [
    `ts=${Temporal.Now.instant().toString({ smallestUnit: "millisecond" })}`,
    `level=${level}`,
    `msg=${quote(msg)}`,
    ...pairs(fields).map(([k, s]) => `${k}=${s}`),
  ].join(" ");

export const logger = (opts: { verbose: boolean; tty?: boolean }): Logger => {
  const tty = opts.tty ?? (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);
  const write = (level: Level, msg: string, fields: Fields = {}) => {
    if (level === "debug" && !opts.verbose) return;
    const line = tty ? pretty(level, msg, fields) : logfmt(level, msg, fields);
    (level === "warn" || level === "error" ? process.stderr : process.stdout).write(`${line}\n`);
  };
  return {
    debug: (m, f) => write("debug", m, f),
    info: (m, f) => write("info", m, f),
    warn: (m, f) => write("warn", m, f),
    error: (m, f) => write("error", m, f),
  };
};

export const format = { pretty, logfmt };
