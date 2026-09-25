import {
  type Attributes,
  context,
  type Context,
  type Counter,
  createContextKey,
  type Histogram,
  metrics,
  propagation,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { type Failure, type RA, ResultAsync } from "@skoop/std/result";

export { SpanKind, SpanStatusCode } from "@opentelemetry/api";
export type { Attributes, Span } from "@opentelemetry/api";

// Everything here goes through the global OpenTelemetry API, which is a no-op
// until the entry point installs providers (packages/cli/src/telemetry.ts).
const tracer = () => trace.getTracer("skoop");

const failed = (span: Span, f: Failure) => {
  span.setStatus({ code: SpanStatusCode.ERROR, message: f.message });
  span.setAttribute("error.type", f.scope);
};

export type SpanOpts = { attributes?: Attributes; kind?: SpanKind };

// `fn` runs inside the span, so logs and child spans it starts carry its ids.
export const inSpan = <T>(name: string, opts: SpanOpts, fn: (span: Span) => RA<T>): RA<T> =>
  new ResultAsync(
    tracer().startActiveSpan(name, opts, async (span) => {
      const r = await fn(span);
      if (r.isErr()) failed(span, r.error);
      span.end();
      return r;
    }),
  );

// For work whose end is not a callback's return, like a process handed back
// to the caller while it runs. Child of the active span; the caller ends it.
export const startSpan = (name: string, opts: SpanOpts = {}): Span => tracer().startSpan(name, opts);

// For handlers that answer with a Promise, not a ResultAsync. `parent` carries
// a remote caller's traceparent in.
export const inSpanAsync = <T>(
  name: string,
  opts: SpanOpts & { parent?: Headers },
  fn: (span: Span) => Promise<T>,
): Promise<T> => {
  const ctx = opts.parent
    ? propagation.extract(context.active(), opts.parent, {
        keys: (h) => [...h.keys()],
        get: (h, k) => h.get(k) ?? undefined,
      })
    : context.active();
  return tracer().startActiveSpan(name, opts, ctx, (span) => fn(span).finally(() => span.end()));
};

// W3C traceparent for an outbound request, so the far side joins this trace.
export const traceHeaders = (): Record<string, string> => {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier;
};

// Who a request is for, carried by the context so every span and log line
// under it names them without being handed it. Background work has nobody.
export type User = { "user.id"?: number; "user.name"?: string; "skoop.client"?: string; "skoop.via"?: "cast" };
const USER = createContextKey("skoop.user");
const isUser = (v: unknown): v is User => typeof v === "object" && v !== null;
export const withUser = <T>(user: User, fn: () => T): T => context.with(context.active().setValue(USER, user), fn);
export const userOf = (ctx: Context = context.active()): User => {
  const v = ctx.getValue(USER);
  return isUser(v) ? v : {};
};

// Facts learnt after the span started (who the caller is, which download matched).
export const annotate = (attributes: Attributes) => trace.getActiveSpan()?.setAttributes(attributes);

export const activeTraceId = (): string | undefined => {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx && trace.isSpanContextValid(ctx) ? ctx.traceId : undefined;
};

// The metrics API has no proxy: a meter taken before the SDK is installed
// stays a no-op forever. Instruments are therefore made on first use.
const once = <T>(make: () => T) => {
  const cell: { v?: T } = {};
  return () => (cell.v ??= make());
};
const meter = () => metrics.getMeter("skoop");
const histogram = (name: string, description: string, unit = "s") =>
  once((): Histogram => meter().createHistogram(name, { description, unit }));
const counter = (name: string, description: string) =>
  once((): Counter => meter().createCounter(name, { description }));

export const instruments = {
  httpServer: histogram("http.server.request.duration", "Daemon HTTP requests"),
  httpClient: histogram("http.client.request.duration", "Outbound provider requests, per attempt"),
  process: histogram("skoop.process.duration", "External binaries (ffmpeg, ffprobe, mkvextract)"),
  processCpu: histogram("skoop.process.cpu", "CPU time (user + system) of external binaries"),
  reconcile: histogram("skoop.reconcile.duration", "Reconcile passes"),
  enrich: histogram("skoop.enrich.duration", "Enrichment runs"),
  search: histogram("skoop.search.duration", "Indexer searches"),
  events: counter("skoop.events", "Download and library events, by type"),
};

// A value read when the exporter asks (every export interval), for counts
// that already live somewhere: connected clients, downloads by state. Call after
// the SDK is installed; before that it registers with the no-op meter.
export const gauge = (name: string, description: string, read: () => { value: number; attributes?: Attributes }[]) =>
  meter()
    .createObservableGauge(name, { description })
    .addCallback((r) => {
      for (const o of read()) r.observe(o.value, o.attributes);
    });

// A running total of CPU seconds turned into the fraction of one core used
// since the previous call, so a chart reads the same at any bucket width.
// Undefined on the first call and whenever the total cannot be read.
export const utilization = (read: () => number | undefined, now = () => performance.now()) => {
  const last = { cpu: read(), at: now() };
  return (): number | undefined => {
    const cpu = read();
    const at = now();
    const used =
      cpu === undefined || last.cpu === undefined || at <= last.at
        ? undefined
        : (cpu - last.cpu) / ((at - last.at) / 1000);
    last.cpu = cpu;
    last.at = at;
    return used;
  };
};

// A finished child's CPU. Bun's cpuTime is microseconds as a bigint although
// its types say number. Its maxRSS is left out: on Linux a spawned child's
// peak starts at the parent's resident size, so it reports the daemon's.
export const recordProcess = (
  span: Span,
  name: string,
  code: number,
  elapsed: number,
  usage: { cpuTime: { total: number | bigint } } | undefined,
) => {
  const attributes = { "process.executable.name": name, "process.exit.code": code };
  span.setAttribute("process.exit.code", code);
  instruments.process().record(elapsed, attributes);
  if (!usage) return;
  const cpu = Number(usage.cpuTime.total) / 1e6;
  span.setAttribute("skoop.process.cpu", cpu);
  instruments.processCpu().record(cpu, attributes);
};

export const seconds = (start: number) => (performance.now() - start) / 1000;
