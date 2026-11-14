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

// Media URLs carry the access token in their query (a <video> cannot send a
// header), and the browser SDK records URLs whole, in span attributes and in
// session replays. Masked byte for byte, so protobuf lengths still hold.
export const maskTokens = (body: Uint8Array<ArrayBuffer>, gzip: boolean): Uint8Array<ArrayBuffer> => {
  const raw = Buffer.from(gzip ? Bun.gunzipSync(body) : body).toString("latin1");
  const masked = new Uint8Array(
    Buffer.from(
      raw.replace(/(access_token=)([\w.-]+)/g, (_, key: string, token: string) => key + "*".repeat(token.length)),
      "latin1",
    ),
  );
  return gzip ? Bun.gzipSync(masked) : masked;
};

// The web app's own telemetry goes through the daemon: a browser reaches no
// collector itself, and the cookie keeps it to signed-in users. `relay` stays
// out of `observe`, or every export would be a span and a log line of its own.
export const otelApi = ({ guard, respond }: Pick<Ctx, "guard" | "respond">, target: OtlpRelay | undefined) => {
  const forward = (signal: "traces" | "logs") =>
    guard("account", (req: Request) => {
      if (!target) return new Response(null, { status: 404 });
      const encoding = req.headers.get("content-encoding");
      if (encoding !== null && encoding !== "gzip") return new Response(null, { status: 415 });
      // A bare fetch on purpose: adapters/http.ts would send it to the e2e fake and retry it.
      return attemptAsync(
        "otel",
        req.bytes().then((bytes) =>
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
            body: maskTokens(bytes, encoding === "gzip"),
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
