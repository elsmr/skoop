import { trace } from "@opentelemetry/api";
import { userOf } from "./telemetry";
import type { Failure } from "@skoop/std/result";

export type Level = "debug" | "info" | "warn" | "error";
export type Fields = Record<string, unknown>;
export type Sink = (level: Level, msg: string, fields: Fields) => void;

export type Logger = Record<Level, (msg: string, fields?: Fields) => void> & {
  // A failure someone chose to carry on past; `warn` unless the caller knows better.
  failure: (f: Failure, level?: Level) => void;
  with: (fields: Fields) => Logger;
  enabled: (level: Level) => boolean;
};

const RANK: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };
export const isLevel = (s: string): s is Level => s in RANK;

// The process has one log, like it has one stderr: the entry point picks the
// sinks and the threshold once, and every layer below writes without being
// handed a logger. Silent until then, so tests and library callers stay quiet.
const state: { sinks: Sink[]; min: number } = { sinks: [], min: RANK.info };

export const configureLog = (o: { sinks?: Sink[]; level?: Level }) => {
  if (o.sinks) state.sinks = o.sinks;
  if (o.level) state.min = RANK[o.level];
};

const traceFields = (): Fields => {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx && trace.isSpanContextValid(ctx) ? { trace_id: ctx.traceId, span_id: ctx.spanId } : {};
};

const causeOf = (f: Failure): Fields =>
  f.cause instanceof Error && f.cause.message !== f.message ? { cause: f.cause.message } : {};

const make = (bound: Fields): Logger => {
  const enabled = (level: Level) => state.sinks.length > 0 && RANK[level] >= state.min;
  const write =
    (level: Level) =>
    (msg: string, fields: Fields = {}) => {
      if (!enabled(level)) return;
      const all = { ...userOf(), ...bound, ...fields, ...traceFields() };
      for (const sink of state.sinks) sink(level, msg, all);
    };
  return {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    failure: (f, level = "warn") => write(level)(f.message, { scope: f.scope, ...causeOf(f) }),
    with: (fields) => make({ ...bound, ...fields }),
    enabled,
  };
};

export const log: Logger = make({});
