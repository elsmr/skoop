import { type Fields, isLevel, type Level, type Sink } from "@skoop/core";
import { c, color } from "./style";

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

// One line per record. On a terminal (or FORCE_COLOR): local clock, coloured
// level, dim keys. Piped or under systemd/launchd: logfmt with a full
// timestamp, so `journalctl`, `grep download=8` and log shippers all read it
// unchanged; `skoop daemon logs` renders those back through pretty().
const LEVEL_COLOR: Record<Level, (s: string) => string> = {
  debug: c.dim,
  info: c.cyan,
  warn: c.yellow,
  error: c.red,
};

const pretty = (level: Level, msg: string, fields: Fields, at = Temporal.Now.instant()) =>
  [
    c.dim(at.toZonedDateTimeISO(Temporal.Now.timeZoneId()).toPlainTime().toString({ smallestUnit: "second" })),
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

// Span ids are for the telemetry backend and `grep trace_id=`; on a terminal
// they only push the message off screen.
const TERMINAL_HIDDEN = new Set(["span_id"]);

// `stderr` keeps a command's stdout (its --json) clean.
export const terminal =
  (tty = color, to: "split" | "stderr" = "split"): Sink =>
  (level, msg, fields) => {
    const line = tty
      ? pretty(level, msg, Object.fromEntries(Object.entries(fields).filter(([k]) => !TERMINAL_HIDDEN.has(k))))
      : logfmt(level, msg, fields);
    (to === "stderr" || level === "warn" || level === "error" ? process.stderr : process.stdout).write(`${line}\n`);
  };

// A logfmt line back to its parts; undefined for anything else (journalctl
// banners, stack traces). Journal and docker prefixes before `ts=` are dropped.
const PAIR = /(\w+)=("(?:[^"\\]|\\.)*"|\S*)/g;
export const parseLogfmt = (
  line: string,
): { at: Temporal.Instant; level: Level; msg: string; fields: Fields } | undefined => {
  const start = line.indexOf("ts=");
  if (start < 0) return undefined;
  const unquote = (v: string): string => (v.startsWith('"') ? String(JSON.parse(v)) : v);
  const raw: Record<string, string> = Object.fromEntries(
    Array.from(line.slice(start).matchAll(PAIR), ([, k, v]) => [k, unquote(v ?? "")]),
  );
  const { ts, level, msg, ...fields } = raw;
  if (ts === undefined || level === undefined || !isLevel(level) || msg === undefined) return undefined;
  try {
    return { at: Temporal.Instant.from(ts), level, msg, fields };
  } catch {
    return undefined;
  }
};

export const format = { pretty, logfmt };
