import * as v from "valibot";
import { backoff } from "@skoop/std/backoff";
import { log } from "../log";
import { inSpan, instruments, seconds, SpanKind, traceHeaders } from "../telemetry";
import { parse } from "@skoop/contract";
import {
  attemptAsync,
  err,
  errAsync,
  type Failure,
  failure,
  fromSafe,
  ok,
  type RA,
  ResultAsync,
} from "@skoop/std/result";

const UA = "skoop/0.1 (+https://github.com/elsmr/skoop)";

// Headers as a plain record: spread into a new one, a Headers or tuple list would silently drop its entries.
export type FetchInit = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };
// `anyStatus`: a response of any status is a success, for a protocol whose errors have a body to read.
export type HttpInit = FetchInit & { timeoutMs?: number; retries?: number; anyStatus?: boolean };

type Retry = { attempts: number; baseMs: number; maxMs: number };
const DEFAULT_RETRY: Retry = { attempts: 4, baseMs: 500, maxMs: 15000 };
const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
// Whether what is sent to `url` stays unread on the way: https, or this machine.
export const isSecureUrl = (url: string) => {
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" || (protocol === "http:" && LOOPBACK.test(hostname));
};

const host = (url: string) => new URL(url).host;

// Retry-After is either seconds or an HTTP date.
const retryAfterMs = (res: Response): number | undefined => {
  const h = res.headers.get("retry-after");
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return secs * 1000;
  const at = Date.parse(h);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
};

// Network errors and timeouts carry no `http`; only real responses do.
type HttpFailure = Failure & { http?: { status: number; retryAfterMs?: number } };

const Status = v.object({ http: v.object({ status: v.number() }) });
export const statusOf = (f: Failure): number | undefined => (v.is(Status, f) ? f.http.status : undefined);

const httpFailure = (scope: string, url: string, res: Response): HttpFailure => ({
  scope,
  message: `HTTP ${res.status} from ${host(url)}`,
  http: { status: res.status, retryAfterMs: retryAfterMs(res) },
});

// End-to-end tests point every provider at one fake server, keyed by the
// original host: https://api.example/x → $SKOOP_E2E_UPSTREAM/api.example/x.
export const upstream = (url: string) => {
  const fake = process.env.SKOOP_E2E_UPSTREAM;
  if (!fake) return url;
  const u = new URL(url);
  return `${fake}/${u.host}${u.pathname}${u.search}`;
};

// Under test the fake is the whole world, so nothing is announced or looked
// for on real networks either: no DHT, no UPnP, no mDNS.
export const underTest = (): boolean => Boolean(process.env.SKOOP_E2E_UPSTREAM);

// Host and path only: provider keys ride in query strings (apikey=, api_key=).
const redacted = (url: string) => {
  const u = new URL(url);
  return `${u.host}${u.pathname}`;
};

const once = (
  scope: string,
  url: string,
  { timeoutMs = 8000, retries: _, anyStatus = false, ...init }: HttpInit,
  attempt: number,
): ResultAsync<Response, HttpFailure> => {
  const method = (init.method ?? "GET").toUpperCase();
  const attributes = { "http.request.method": method, "server.address": host(url), "skoop.provider": scope };
  return inSpan(`${method} ${host(url)}`, { kind: SpanKind.CLIENT, attributes }, (span) => {
    const start = performance.now();
    const done = (status: number | string) => {
      span.setAttribute("http.response.status_code", status);
      instruments.httpClient().record(seconds(start), { ...attributes, "http.response.status_code": status });
      log.debug("http.client", {
        provider: scope,
        method,
        url: redacted(url),
        status,
        attempt,
        ms: Math.round(performance.now() - start),
      });
    };
    return ResultAsync.fromPromise(
      fetch(upstream(url), {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": UA, ...traceHeaders(), ...init.headers },
      }),
      failure(scope),
    )
      .orTee((f) => done(f.message.includes("timed out") ? "timeout" : "network"))
      .andThen((res) => {
        done(res.status);
        return res.ok || anyStatus ? ok(res) : err(httpFailure(scope, url, res));
      });
  });
};

// Those and RETRYABLE statuses get another go. 4xx other than 408/425/429
// are the caller's problem.
const retryable = (f: HttpFailure) => f.http === undefined || RETRYABLE.has(f.http.status);

const idempotent = (init: HttpInit) => ["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase());

const withRetry = (scope: string, url: string, init: HttpInit, r: Retry, attempt = 0): RA<Response> =>
  once(scope, url, init, attempt).orElse((f): RA<Response> => {
    if (attempt + 1 >= r.attempts || !retryable(f)) return errAsync(f);
    const wait = Math.min(r.maxMs, f.http?.retryAfterMs ?? backoff(attempt, r));
    log.debug("http.retry", {
      provider: scope,
      url: redacted(url),
      err: f.message,
      wait_ms: wait,
      attempt: attempt + 1,
    });
    return fromSafe(Bun.sleep(wait)).andThen(() => withRetry(scope, url, init, r, attempt + 1));
  });

export const request = (scope: string, url: string, init: HttpInit = {}): RA<Response> => {
  const attempts = init.retries ?? (idempotent(init) ? DEFAULT_RETRY.attempts : 1);
  return withRetry(scope, url, init, { ...DEFAULT_RETRY, attempts });
};

export const getJson = <T>(
  scope: string,
  url: string,
  schema: v.GenericSchema<unknown, T>,
  init: HttpInit = {},
): RA<T> =>
  request(scope, url, { ...init, headers: { Accept: "application/json", ...init.headers } })
    .andThen((res) => attemptAsync<unknown>(scope, res.json()))
    .andThen(parse(scope, schema));

export const getText = (scope: string, url: string, init: HttpInit = {}): RA<string> =>
  request(scope, url, init).andThen((res) => attemptAsync(scope, res.text()));

export const qs = (params: Record<string, string | number | boolean | undefined>) =>
  new URLSearchParams(
    Object.entries(params).flatMap(([k, val]) => (val === undefined ? [] : [[k, String(val)]])),
  ).toString();
