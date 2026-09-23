import {
  type Attributes,
  context,
  type Counter,
  type Histogram,
  metrics,
  propagation,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { ResultAsync } from "neverthrow";
import type { Failure, RA } from "./result";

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

// Facts learnt after the span started (who the caller is, which job matched).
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
  reconcile: histogram("skoop.reconcile.duration", "Reconcile passes"),
  enrich: histogram("skoop.enrich.duration", "Enrichment runs"),
  search: histogram("skoop.search.duration", "Indexer searches"),
  events: counter("skoop.events", "Job and library events, by type"),
};

// A value read when the exporter asks (every export interval), for counts
// that already live somewhere: connected clients, jobs by state. Call after
// the SDK is installed; before that it registers with the no-op meter.
export const gauge = (name: string, description: string, read: () => { value: number; attributes?: Attributes }[]) =>
  meter()
    .createObservableGauge(name, { description })
    .addCallback((r) => {
      for (const o of read()) r.observe(o.value, o.attributes);
    });

export const seconds = (start: number) => (performance.now() - start) / 1000;
