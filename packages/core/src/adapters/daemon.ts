import * as v from "valibot";
import { CLIENTS, readCliSecret } from "../auth";
import { parse, parseJsonWith } from "@skoop/contract";
import { inSpan, SpanKind, SpanStatusCode, traceHeaders } from "../telemetry";
import { attemptAsync, err, fail, okAsync, type RA } from "@skoop/std/result";
import type { FetchInit } from "./http";

const TokenWire = v.object({ access_token: v.string(), expires_in: v.number() });

// Another Skoop process reaching the daemon's API as the `skoop-cli` OAuth
// client (client_credentials, RFC 6749 §4.4); the secret is the file the
// daemon wrote for exactly this. Failures carry the caller's scope. A fetch
// that never connects is `unreachable`; the daemon answering with an error
// is `daemon: HTTP …`, so callers can tell the two apart. A daemon that is
// up while the secret cannot be read (another user's file) is `daemon: …`
// too: doing the work here instead would run it as the wrong user.

// Routes answer `{ error: { message } }`; the auth guard answers `{ error: "…" }`.
export const daemonReason = (body: string) =>
  parseJsonWith("daemon", v.object({ error: v.union([v.string(), v.object({ message: v.string() })]) }), body)
    .map((e) => (typeof e.error === "string" ? e.error : e.error.message))
    .unwrapOr(body);

// `base` is the daemon's own loopback URL (config localUrl).
export const daemonClient = (scope: string, base: string, secretPath: string, unreachable: string) => {
  const down = () => fail(scope, unreachable);
  // Loopback, so not adapters/http.ts; still a client span, and the daemon's
  // side joins it. No timeout for a stream: it is read for as long as the run lasts.
  const send = (url: string, init: FetchInit, timeoutMs?: number): RA<Response> => {
    const method = (init.method ?? "GET").toUpperCase();
    const path = url.split("?")[0] ?? url;
    return inSpan(
      `${method} ${path}`,
      { kind: SpanKind.CLIENT, attributes: { "http.request.method": method, "url.path": path } },
      (span) =>
        attemptAsync(
          scope,
          fetch(`${base}${url}`, {
            ...init,
            // Names the caller in the daemon's request spans, where Bun's default says nothing.
            headers: { "User-Agent": `skoop/0.1 (${scope})`, ...traceHeaders(), ...init.headers },
            ...(timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
          }),
        )
          .mapErr(down)
          .andTee((res) => {
            span.setAttribute("http.response.status_code", res.status);
            if (res.status >= 400) span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${res.status}` });
          }),
    );
  };
  const http = <T>(url: string, schema: v.GenericSchema<unknown, T>, init: FetchInit = {}): RA<T> =>
    send(url, init, 30_000).andThen((res) =>
      res.ok
        ? attemptAsync<unknown>(scope, res.json()).andThen(parse(scope, schema))
        : attemptAsync(scope, res.text()).andThen((t) =>
            err(fail(scope, `daemon: HTTP ${res.status} ${daemonReason(t)}`)),
          ),
    );
  const cache: { token?: string; until: number } = { until: 0 };
  const token = (): RA<string> =>
    cache.token && Date.now() < cache.until
      ? okAsync(cache.token)
      : readCliSecret(secretPath)
          .orElse((f) =>
            http("/health", v.unknown()).andThen(() =>
              err(fail(scope, `daemon: ${secretPath} unreadable (${f.message}); run this as the daemon's user`)),
            ),
          )
          .andThen((secret) =>
            http("/oauth/token", TokenWire, {
              method: "POST",
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Authorization: `Basic ${btoa(`${CLIENTS.cli.id}:${secret}`)}`,
              },
              body: new URLSearchParams({ grant_type: "client_credentials", scope: CLIENTS.cli.scopes.join(" ") }),
            }),
          )
          .map((t) => {
            cache.token = t.access_token;
            cache.until = Date.now() + (t.expires_in - 30) * 1000;
            return t.access_token;
          });
  // `path` is absolute on the daemon: "/api/…".
  const call = <T>(path: string, schema: v.GenericSchema<unknown, T>, init: FetchInit = {}): RA<T> =>
    token().andThen((bearer) =>
      http(path, schema, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${bearer}` },
      }),
    );
  // An event stream (`/events`); the caller reads the response and judges its status.
  const stream = (path: string): RA<Response> =>
    token().andThen((bearer) =>
      send(path, { headers: { Authorization: `Bearer ${bearer}`, Accept: "text/event-stream" } }),
    );
  return { call, token, stream };
};

export const isDaemonError = (message: string) => message.startsWith("daemon:");
