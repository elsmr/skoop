import { context, metrics, propagation, trace } from "@opentelemetry/api";
import { type AnyValue, type AnyValueMap, logs, SeverityNumber } from "@opentelemetry/api-logs";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { parseKeyPairsIntoRecord, W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { AlwaysOffSampler, BatchSpanProcessor, type SpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import type { OtlpRelay } from "@skoop/api";
import { type Level, type Sink, userOf } from "@skoop/core";

// The standard OTEL_* variables, read by the exporters themselves; any
// endpoint set turns export on. Nothing leaves the process otherwise.
const exporting = (env = process.env) =>
  env.OTEL_SDK_DISABLED !== "true" &&
  [
    env.OTEL_EXPORTER_OTLP_ENDPOINT,
    env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT,
    env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT,
  ].some(Boolean);

// The collector the exporters above send to, resolved as they do it, so the
// web app's telemetry can be relayed there too (api/src/otel.ts).
export const relayTarget = (env = process.env): OtlpRelay | undefined => {
  if (!exporting(env)) return undefined;
  const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.replace(/\/$/, "");
  const tracesTo = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? (base && `${base}/v1/traces`);
  const logsTo = env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT ?? (base && `${base}/v1/logs`);
  const { "service.name": _, ...resource } = parseKeyPairsIntoRecord(env.OTEL_RESOURCE_ATTRIBUTES);
  return tracesTo && logsTo
    ? { traces: tracesTo, logs: logsTo, headers: parseKeyPairsIntoRecord(env.OTEL_EXPORTER_OTLP_HEADERS), resource }
    : undefined;
};

const SEVERITY: Record<Level, SeverityNumber> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

// The record carries trace and span ids from the active context itself.
const scalar = (v: unknown): AnyValue =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : JSON.stringify(v);
const attributesOf = (fields: Record<string, unknown>): AnyValueMap =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([k, v]): [string, AnyValue][] =>
      k === "trace_id" || k === "span_id" || v === undefined || v === null
        ? []
        : [[k, Array.isArray(v) ? v.map(scalar) : scalar(v)]],
    ),
  );

export type Telemetry = { sink?: Sink; shutdown: () => Promise<void> };

// Every span started under a request names its user, so a provider call or
// an ffmpeg run filters by who caused it like the request does.
const stampUser: SpanProcessor = {
  onStart: (span, parent) => span.setAttributes(userOf(parent)),
  onEnd: () => {},
  forceFlush: async () => {},
  shutdown: async () => {},
};

// Trace ids exist exporter or not: they are what ties a 500 to its log lines
// in a plain logfmt file too. Without an exporter nothing is sampled, so a
// span is an id and nothing more: no attributes kept, nothing buffered.
export const startTelemetry = (service: { name: string; version: string }): Telemetry => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  const resource = resourceFromAttributes({ "service.name": service.name, "service.version": service.version }).merge(
    detectResources({ detectors: [envDetector] }),
  );
  if (!exporting()) {
    trace.setGlobalTracerProvider(new TracerProvider({ resource, sampler: new AlwaysOffSampler() }));
    return { shutdown: async () => {} };
  }
  const tracer = new TracerProvider({
    resource,
    spanProcessors: [stampUser, new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
  });
  const meter = new MeterProvider({
    resource,
    readers: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 30_000 })],
  });
  const logger = new LoggerProvider({
    resource,
    processors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })],
  });
  trace.setGlobalTracerProvider(tracer);
  metrics.setGlobalMeterProvider(meter);
  logs.setGlobalLoggerProvider(logger);
  const otel = logger.getLogger("skoop");
  return {
    sink: (level, msg, fields) =>
      otel.emit({ severityNumber: SEVERITY[level], severityText: level, body: msg, attributes: attributesOf(fields) }),
    // Best-effort on the way out: a collector that is down must not hold the exit.
    shutdown: () =>
      Promise.race([
        Promise.allSettled([tracer.shutdown(), meter.shutdown(), logger.shutdown()]).then(() => undefined),
        Bun.sleep(3_000),
      ]),
  };
};
