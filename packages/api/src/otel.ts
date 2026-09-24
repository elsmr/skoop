import { log } from "@skoop/core";
import type { Ctx } from "./api";
import { attemptAsync, okAsync } from "@skoop/std/result";

// The collector the daemon exports to, as its OTLP exporters resolve it.
export type OtlpRelay = {
  traces: string;
  logs: string;
  headers: Record<string, string>;
  resource: Record<string, string>;
};

// The web app's own telemetry goes through the daemon: a browser reaches no
// collector itself, and the cookie keeps it to signed-in users. `relay` stays
// out of `observe`, or every export would be a span and a log line of its own.
export const otelApi = ({ guard, respond }: Pick<Ctx, "guard" | "respond">, target: OtlpRelay | undefined) => {
  const forward = (signal: "traces" | "logs") =>
    guard("account", (req: Request) => {
      if (!target) return new Response(null, { status: 404 });
      // A bare fetch on purpose: adapters/http.ts would send it to the e2e fake and retry it.
      return attemptAsync(
        "otel",
        req.arrayBuffer().then((body) =>
          fetch(target[signal], {
            method: "POST",
            // Only what describes the body: the SDK's own `authorization` and the cookie stay here.
            headers: {
              ...target.headers,
              ...Object.fromEntries(
                ["content-type", "content-encoding"].flatMap((h) => {
                  const value = req.headers.get(h);
                  return value ? [[h, value]] : [];
                }),
              ),
            },
            body,
          }),
        ),
      ).match(
        (res) => new Response(null, { status: res.status }),
        (f) => {
          log.debug("otel relay failed", { reason: f.message });
          return new Response(null, { status: 502 });
        },
      );
    });
  return {
    routes: {
      "/api/telemetry": {
        GET: guard("account", () =>
          respond(okAsync({ export: target !== undefined, resource: target?.resource ?? {} })),
        ),
      },
    },
    relay: {
      "/otel/v1/traces": { POST: forward("traces") },
      "/otel/v1/logs": { POST: forward("logs") },
    },
  };
};
