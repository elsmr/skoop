import { createHash } from "node:crypto";
import {
  activeTraceId,
  attemptAsync,
  inSpanAsync,
  instruments,
  log,
  seconds as elapsed,
  SpanKind,
  SpanStatusCode,
  errAsync,
  fail,
  type Failure,
  ImdbId,
  lift,
  type MediaItem,
  okAsync,
  parse,
  type R,
  type RA,
  ResultAsync,
} from "@skoop/core";
import * as v from "valibot";
import type { Caller } from "./oauth";

export const missing = (message: string) => fail("not-found", message);
export const status = (f: Failure) =>
  f.scope === "api" || f.scope === "invalid" ? 400 : f.scope === "auth" ? 403 : f.scope === "not-found" ? 404 : 500;
// The failure behind a response, for the request wrapper to log; a 500 is
// otherwise only visible to whoever received it.
export const failures = new WeakMap<Response, Failure>();
// `trace` is what a bug report quotes: the id every log line of that request carries.
export const failure = (f: Failure) => {
  const res = Response.json(
    {
      error: {
        scope: f.scope,
        message: f.message,
        ...(f.code ? { code: f.code, params: f.params } : {}),
        trace: activeTraceId(),
      },
    },
    { status: status(f) },
  );
  failures.set(res, f);
  return res;
};
// Media is fetched cross-origin by cast receivers, hence the open CORS.
export const passthrough = (ra: RA<Response>) =>
  ra.match((r) => {
    r.headers.set("Access-Control-Allow-Origin", "*");
    return r;
  }, failure);
export const Key = v.pipe(v.string(), v.regex(/^(movie|S\d{2}E\d{2})$/));
export const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;
// HTTP/1.0 without Host leaves req.url a bare path; the base is never used otherwise.
export const urlOf = (req: Request) => new URL(req.url, "http://localhost");
// A file with validators, like Express's sendFile: a matching If-None-Match
// or If-Modified-Since is a 304 that still carries the cache headers, so the
// freshness window restarts. Undefined when there is no such file.
export const fileResponse = async (
  req: Request,
  path: string,
  headers: Record<string, string>,
): Promise<Response | undefined> => {
  const file = Bun.file(path);
  const s = await file.stat().catch(() => undefined);
  if (!s?.isFile()) return undefined;
  const mtime = Math.floor(s.mtimeMs / 1000) * 1000;
  const etag = `W/"${s.size.toString(16)}-${mtime.toString(16)}"`;
  const h = { ...headers, ETag: etag, "Last-Modified": new Date(mtime).toUTCString() };
  const inm = req.headers.get("if-none-match");
  const ims = Date.parse(req.headers.get("if-modified-since") ?? "");
  const fresh = inm ? inm.split(",").some((t) => t.trim() === etag) : Number.isFinite(ims) && mtime <= ims;
  return fresh ? new Response(null, { status: 304, headers: h }) : new Response(file, { headers: h });
};
// JSON over the wire gets a validator, so an unchanged answer is a 304, and
// is compressed on the fly unless it is small enough that the header would
// eat the gain; streams and files are left alone.
export const GZIP_MIN = 1400;
export const gzipped = async (req: Request, res: Response): Promise<Response> => {
  if (
    res.status !== 200 ||
    res.headers.has("content-encoding") ||
    !res.headers.get("content-type")?.startsWith("application/json")
  )
    return res;
  const bytes = new Uint8Array(await res.arrayBuffer());
  const etag = `W/"${createHash("sha256").update(bytes).digest("base64url").slice(0, 16)}"`;
  const headers = new Headers(res.headers);
  headers.set("ETag", etag);
  headers.set("Cache-Control", "private, no-cache");
  if ((req.headers.get("if-none-match") ?? "").split(",").some((t) => t.trim() === etag))
    return new Response(null, { status: 304, headers });
  if (bytes.byteLength < GZIP_MIN || !acceptsEncoding(req, "gzip")) return new Response(bytes, { headers });
  headers.set("Content-Encoding", "gzip");
  headers.set("Vary", "Accept-Encoding");
  headers.delete("content-length");
  return new Response(Bun.gzipSync(bytes), { headers });
};
export const acceptsEncoding = (req: Request, enc: string) =>
  (req.headers.get("accept-encoding") ?? "").split(",").some((e) => e.split(";")[0]?.trim() === enc);
// Method shorthand keeps the request parameter bivariant, so a handler typed
// for one route's params fits without an assertion.
export type Handler = { fn(req: Request, server: Bun.Server<unknown>): Response | Promise<Response> }["fn"];
export type Routes = Record<string, Handler | Partial<Record<string, Handler>>>;
export const compressed = (routes: Routes): Routes => {
  const wrap =
    (h: Handler): Handler =>
    async (req, server) =>
      gzipped(req, await h(req, server));
  const one = (value: Routes[string]) =>
    typeof value === "function"
      ? wrap(value)
      : Object.fromEntries(Object.entries(value).map(([m, h]) => [m, h && wrap(h)]));
  return Object.fromEntries(Object.entries(routes).map(([path, value]) => [path, one(value)]));
};
// One span, one duration sample and one log line per request. The route is
// the template ("/api/items/:imdb"), never the path, so labels stay few; the
// path is logged without its query, which may carry an access token. The
// title a request is about goes on its span only: per-title metric labels
// would grow with the library.
export const titleOf = (route: string, path: string) => {
  const at = path.split("/");
  const seg = (name: string) => {
    const i = route.split("/").indexOf(`:${name}`);
    return i < 0 ? {} : { [`skoop.${name}`]: at[i] };
  };
  return { ...seg("imdb"), ...seg("key") };
};
// A <video> cannot send headers, so its URLs carry the playback's traceparent instead.
export const parentOf = (req: Request) => {
  const carried = urlOf(req).searchParams.get("traceparent") ?? "";
  return TRACEPARENT.test(carried) && !req.headers.has("traceparent")
    ? new Headers({ traceparent: carried })
    : req.headers;
};
// Refusals made outside `respond` (the auth guard, OAuth) carry their reason
// only in the body: `{ error: "…" }` or `{ error: { message } }`.
export const refusalOf = async (res: Response): Promise<string | undefined> => {
  if (res.status < 400 || res.status >= 500 || !res.headers.get("content-type")?.includes("json")) return undefined;
  const body: unknown = await res
    .clone()
    .json()
    .catch(() => undefined);
  const e = typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
  if (typeof e === "string") return e;
  return typeof e === "object" && e !== null && "message" in e && typeof e.message === "string" ? e.message : undefined;
};
export const observed =
  (route: string, h: Handler): Handler =>
  (req, server) => {
    const start = performance.now();
    const attributes = { "http.request.method": req.method, "http.route": route };
    return inSpanAsync(
      `${req.method} ${route}`,
      {
        kind: SpanKind.SERVER,
        parent: parentOf(req),
        attributes: {
          ...attributes,
          ...titleOf(route, urlOf(req).pathname),
          "user_agent.original": req.headers.get("user-agent") ?? undefined,
          "client.address": server.requestIP(req)?.address,
        },
      },
      async (span) => {
        const res = await h(req, server);
        const traceId = activeTraceId();
        if (traceId) res.headers.set("X-Trace-Id", traceId);
        span.setAttribute("http.response.status_code", res.status);
        instruments.httpServer().record(elapsed(start), { ...attributes, "http.response.status_code": res.status });
        const fields = {
          method: req.method,
          path: urlOf(req).pathname,
          status: res.status,
          ms: Math.round(performance.now() - start),
          ip: server.requestIP(req)?.address,
        };
        const f = failures.get(res);
        // A viewer who seeked away aborts its segment request; that 500 reached nobody.
        if (res.status >= 500 && !req.signal.aborted) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: f?.message });
          log.error(f ? `${f.scope}: ${f.message}` : "request failed", {
            ...fields,
            ...(f?.cause instanceof Error ? { cause: f.cause.stack } : {}),
          });
          return res;
        }
        const why = f ? `${f.scope}: ${f.message}` : await refusalOf(res);
        if (why && res.status >= 400) span.setAttribute("skoop.error", why);
        log.debug("http", { ...fields, ...(why ? { err: why } : {}) });
        return res;
      },
    );
  };
export const observe = (routes: Routes): Routes =>
  Object.fromEntries(
    Object.entries(routes).map(([path, value]) => [
      path,
      typeof value === "function"
        ? observed(path, value)
        : Object.fromEntries(Object.entries(value).map(([m, h]) => [m, h && observed(path, h)])),
    ]),
  );
// A file the client is entitled to, or not-found when it is not on disk.
export const served = (req: Request, path: string, cache: string, what: string, vary?: string): RA<Response> =>
  attemptAsync("api", fileResponse(req, path, { "Cache-Control": cache, ...(vary ? { Vary: vary } : {}) })).andThen(
    (r) => (r ? okAsync(r) : errAsync(missing(`no such ${what}`))),
  );
export const body = <V>(req: Request, schema: v.GenericSchema<unknown, V>): RA<V> =>
  attemptAsync("api", req.json()).andThen(parse("api", schema));
export const query = <V>(req: Request, schema: v.GenericSchema<unknown, V>): R<V> =>
  parse("api", schema)(Object.fromEntries(urlOf(req).searchParams));
export const idOf = (raw: string): R<number> => parse("api", v.pipe(v.string(), v.transform(Number), v.integer()))(raw);
export const imdbOf = (raw: string): R<MediaItem["imdbId"]> => parse("api", ImdbId)(raw);
export const positive = v.pipe(v.number(), v.integer(), v.minValue(1));
export const positiveParam = v.pipe(v.string(), v.transform(Number), positive);

export const target = (p: { imdb: string; key: string }) =>
  ResultAsync.combine([lift(imdbOf(p.imdb)), lift(parse("api", Key)(p.key))]);
// Watch state belongs to a person; a token without one (the CLI's) has none.
export const me = (c: Caller): RA<number> =>
  c.userId === undefined ? errAsync(fail("auth", "needs a signed-in user")) : okAsync(c.userId);
