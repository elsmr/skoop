import * as v from "valibot";
import { CLIENTS, readCliSecret } from "../auth";
import { localUrl } from "../config";
import { attemptAsync, err, fail, okAsync, parse, parseJson, type RA } from "../result";
import { traceHeaders } from "../telemetry";

const TokenWire = v.object({ access_token: v.string(), expires_in: v.number() });

// Another skoop process reaching the daemon's API as the `skoop-cli` OAuth
// client (client_credentials, RFC 6749 §4.4); the secret is the file the
// daemon wrote for exactly this. Failures carry the caller's scope. A fetch
// that never connects is `unreachable`; the daemon answering with an error
// is `daemon: HTTP …`, so callers can tell the two apart. A daemon that is
// up while the secret cannot be read (another user's file) is `daemon: …`
// too: doing the work here instead would run it as the wrong user.
// The API's error body is `{ error: { message } }`; anything else is shown as is.
const reason = (body: string) =>
  parseJson("daemon", v.object({ error: v.object({ message: v.string() }) }), body)
    .map((e) => e.error.message)
    .unwrapOr(body);

export const daemonClient = (scope: string, listen: string, secretPath: string, unreachable: string) => {
  const base = localUrl(listen);
  const down = () => fail(scope, unreachable);
  const http = <T>(url: string, schema: v.GenericSchema<unknown, T>, init?: RequestInit): RA<T> =>
    attemptAsync(
      scope,
      fetch(`${base}${url}`, {
        ...init,
        // The daemon's side of a CLI command joins the command's trace.
        headers: { ...traceHeaders(), ...init?.headers },
        signal: AbortSignal.timeout(30_000),
      }),
    )
      .mapErr(down)
      .andThen((res) =>
        res.ok
          ? attemptAsync<unknown>(scope, res.json()).andThen(parse(scope, schema))
          : attemptAsync(scope, res.text()).andThen((t) => err(fail(scope, `daemon: HTTP ${res.status} ${reason(t)}`))),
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
  const call = <T>(path: string, schema: v.GenericSchema<unknown, T>, init: RequestInit = {}): RA<T> =>
    token().andThen((bearer) =>
      http(path, schema, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${bearer}` },
      }),
    );
  return { call, token };
};

export const isDaemonError = (message: string) => message.startsWith("daemon:");
