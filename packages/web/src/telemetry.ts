import type { TelemetryView } from "@skoop/contract";
import { call } from "@/api/http";

// Sessions, spans and console lines to the daemon's collector, relayed by
// /otel/*. The SDK is its own chunk, fetched only when the daemon says it
// runs at debug and exports; nobody else downloads a byte of it.
export const startTelemetry = async () => {
  const res = await call<TelemetryView>("/api/telemetry");
  if (!res.ok || !res.data.export) return;
  const { default: HyperDX } = await import("@hyperdx/browser");
  HyperDX.init({
    // Absolute: the SDK parses it with `new URL` and no base.
    url: `${location.origin}/otel`,
    // Required by the SDK and sent as `authorization`; the relay authenticates by cookie and drops it.
    apiKey: "skoop",
    service: "skoop-web",
    consoleCapture: true,
    disableIntercom: true,
    otelResourceAttributes: res.data.resource,
    // These send a playback's own traceparent (api/watch.ts), which the SDK would replace with its own.
    ignoreUrls: [/\/api\/playback\//, /\/api\/watch\//],
  });
};
