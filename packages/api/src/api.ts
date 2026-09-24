import type { BunRequest } from "bun";
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { readFileSync } from "node:fs";
import { access, constants, mkdir, readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  activeTraceId,
  annotate,
  attemptAsync,
  ClientAdd,
  gauge,
  inSpanAsync,
  instruments,
  log,
  seconds as elapsed,
  SpanKind,
  SpanStatusCode,
  CLIENTS,
  collectChecks,
  type Config,
  type Level,
  createUser,
  type Db,
  defaultTrackers,
  CLIENTS_KEY,
  ClientsOverlay,
  clientsView,
  externalDownloader,
  fromSafe,
  getSetting,
  IMAGE_BACKDROPS,
  IMAGE_CACHE,
  IMAGE_POSTERS,
  IMAGE_THUMBS,
  type Images,
  type ImageStore,
  libraryView,
  deleteFollow,
  deleteIndexer,
  deleteSetting,
  deleteUser,
  getUser,
  hashPassword,
  hideWatch,
  indexerEntries,
  indexerFrom,
  IndexerSpec,
  listHidden,
  listUsers,
  listWatch,
  nextUp,
  PASSWORD_MIN,
  paths,
  putIndexer,
  putSetting,
  ROLES,
  setIndexerEnabled,
  TRACKERS_KEY,
  Trackers,
  LIBRARY_KEY,
  LibraryOverlay,
  QUALITY_KEY,
  QualityOverlay,
  qualityView,
  namedProfile,
  BUILTIN,
  updateUser,
  USER_NAME,
  USER_NAME_MAX,
  type User,
  UserPrefs,
  enqueue,
  episodeKey,
  seasonKey,
  wantKey,
  errAsync,
  fail,
  type Enrichment,
  type NewEnrichment,
  type Failure,
  listRuns,
  runLabel,
  runViews,
  ffprobe,
  filesOf,
  FollowState,
  getFollow,
  getItem,
  getDownload,
  ImdbId,
  isHookEvent,
  type Download,
  type DownloadView,
  Kind,
  libraryEntries,
  libraryIds,
  lift,
  listEnrichments,
  listEvents,
  listFollows,
  listDeviceSessions,
  listDownloads,
  lanAddresses,
  listenPort,
  type MediaItem,
  okAsync,
  parse,
  parseRelease,
  parseScope,
  type Pipeline,
  planWants,
  publicUrl,
  ownOrigin,
  putProgress,
  type R,
  type RA,
  ResultAsync,
  revokeOwnFamily,
  setWatched,
  splitQuery,
  traverse,
  updateFollow,
  type Want,
} from "@skoop/core";
import * as v from "valibot";
import { type HlsOptions, media } from "./media";
import { caster } from "./cast";
import { type Caller, oauth, type OAuthDeps, originOf } from "./oauth";
import { probeCache, scanner } from "./scan";
import { channel } from "./sse";
import type * as T from "./types";

export type ApiDeps = {
  pl: Pipeline;
  db: Db;
  config: Config;
  // Where ffprobe results persist between runs; memory only when absent.
  probeCache?: string;
  // The web app's files by name (web/dist/embed.js), served at /; API only when absent.
  web?: Record<string, string>;
  // Posters and stills, fetched from the providers and served from disk.
  images: Images;
  // Fires after a hook advanced a download; the daemon echoes the new events.
  afterHook?: () => void;
  auth: Pick<OAuthDeps, "key" | "cliSecret" | "setupFile">;
  // Shown in Settings › System; the binary's package version.
  version?: string;
};

// `code` lets the web UI word the refusal in its own language; `message` is for everyone else.
const bad = (message: string, code?: string, params?: Record<string, string | number>) => ({
  ...fail("api", message),
  ...(code ? { code, params } : {}),
});
const missing = (message: string) => fail("not-found", message);
const LOOPBACK_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1)$/;
const status = (f: Failure) =>
  f.scope === "api" ? 400 : f.scope === "auth" ? 403 : f.scope === "not-found" ? 404 : 500;
// The failure behind a response, for the request wrapper to log; a 500 is
// otherwise only visible to whoever received it.
const failures = new WeakMap<Response, Failure>();
// `trace` is what a bug report quotes: the id every log line of that request carries.
const failure = (f: Failure) => {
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
const passthrough = (ra: RA<Response>) =>
  ra.match((r) => {
    r.headers.set("Access-Control-Allow-Origin", "*");
    return r;
  }, failure);

const Key = v.pipe(v.string(), v.regex(/^(movie|S\d{2}E\d{2})$/));
const seconds = v.pipe(v.string(), v.transform(Number), v.number(), v.minValue(0));
const Window = v.object({ from: v.optional(seconds, "0"), to: v.optional(seconds, "600") });
const SubId = v.pipe(v.string(), v.regex(/^[se]\d+$/));
const Nudge = v.object({ seconds: v.pipe(v.number(), v.minValue(-600), v.maxValue(600)) });
const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;
// `s` tells two players on one file apart; the page picks it at random.
const HlsQuery = v.pipe(
  v.object({
    s: v.optional(v.pipe(v.string(), v.maxLength(32)), ""),
    audio: v.optional(v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(0))),
    aac: v.optional(v.string()),
    access_token: v.optional(v.string()),
    sub: v.optional(SubId),
    notext: v.optional(v.string()),
    // Written back into every playlist line: nothing but the W3C shape gets through.
    traceparent: v.optional(v.pipe(v.string(), v.regex(TRACEPARENT))),
  }),
  v.transform((q): HlsOptions => ({
    viewer: q.s,
    audio: q.audio,
    aac: q.aac !== undefined,
    token: q.access_token,
    sub: q.sub,
    text: q.notext === undefined,
    trace: q.traceparent,
  })),
);
const HlsName = v.union([
  v.literal("master.m3u8"),
  v.literal("index.m3u8"),
  v.literal("init.mp4"),
  v.pipe(v.string(), v.regex(/^\d+\.m4s$/)),
]);
// What the page itself would play, token included, so the daemon repeats no URL logic.
const CastPath = v.pipe(
  v.string(),
  v.regex(/^\/media\/tt\d+\/(movie|S\d{2}E\d{2})\/(hls\/master\.m3u8|file)\?[^#]*\baccess_token=/),
);
// The receiver validates style keys itself; here it only has to be an object.
const CastSubtitles = {
  subtitle: v.optional(v.nullable(SubId)),
  offset: v.optional(v.pipe(v.number(), v.minValue(-600), v.maxValue(600))),
  style: v.optional(v.record(v.string(), v.unknown())),
  styleHdr: v.optional(v.record(v.string(), v.unknown())),
};
const CastLoad = v.object({
  path: CastPath,
  start: v.optional(v.pipe(v.number(), v.minValue(0))),
  title: v.optional(v.pipe(v.string(), v.maxLength(200))),
  label: v.optional(v.pipe(v.string(), v.maxLength(200))),
  ...CastSubtitles,
});
const CastStyle = v.object({ style: v.record(v.string(), v.unknown()), styleHdr: v.record(v.string(), v.unknown()) });
// The style a TV keeps, in the settings table under its device id.
const castStyleKey = (id: string) => `cast.${id}.subtitles`;
const CastCommand = v.variant("type", [
  v.object({ type: v.picklist(["play", "pause", "stop"]) }),
  v.object({ type: v.literal("seek"), seconds: v.pipe(v.number(), v.minValue(0)) }),
  v.object({ type: v.literal("subtitles"), ...CastSubtitles }),
]);
const SubName = v.union([v.literal("index.m3u8"), v.pipe(v.string(), v.regex(/^\d+\.vtt$/))]);

// HTTP/1.0 without Host leaves req.url a bare path; the base is never used otherwise.
const urlOf = (req: Request) => new URL(req.url, "http://localhost");

// A file with validators, like Express's sendFile: a matching If-None-Match
// or If-Modified-Since is a 304 that still carries the cache headers, so the
// freshness window restarts. Undefined when there is no such file.
const fileResponse = async (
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
const IMMUTABLE = "public, max-age=31536000, immutable";
// An image URL names a file written once, so it is immutable too; private,
// since it is served to a signed-in user. A trickplay sheet is regenerated
// when the file behind its key is replaced, so it revalidates daily (a 304).
const IMAGE_HEADERS = "private, max-age=31536000, immutable, no-transform";
const SHEET_CACHE = "private, max-age=86400, no-transform";
// The image types a client names in Accept, which pick the stored variant it
// gets (images.ts). `image/*` is a promise about nothing in particular.
const acceptedImages = (req: Request): Set<string> =>
  new Set(
    (req.headers.get("accept") ?? "")
      .split(",")
      .map((part) => part.split(";")[0]?.trim() ?? "")
      .filter((type) => type.startsWith("image/") && !type.endsWith("/*")),
  );

// Images live outside /api: they are files, named by what they are.
const IMAGES = "/images";
// A stored image's name, as images.ts writes them; anything else in an image field is a provider URL.
const STORED_NAME = /^tt\d+-[0-9a-f]{8}$/;
// Rewrites every image reference a payload carries to a path on this origin,
// so the browser only ever talks to here. A stored `poster`, `backdrop` or
// `thumb` names a file; a backdrop's small cut stands in as `thumb` for a
// title without one. A provider URL there, or in `still`, goes through the lazy cache, which drops what is not one of the
// providers'. Runs on SSE payloads too.
const localizer = (pictures: Images) => {
  const cached = (url: unknown) => {
    const key = typeof url === "string" ? pictures.cache(url) : undefined;
    return key ? `${IMAGES}/${IMAGE_CACHE}/${key}` : undefined;
  };
  const stored = (store: ImageStore, name: unknown) =>
    typeof name === "string" && STORED_NAME.test(name) ? `${IMAGES}/${store}/${name}` : undefined;
  const localize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(localize);
    if (value === null || typeof value !== "object") return value;
    // Only plain objects are walked; Temporal values and the like serialise
    // themselves and have no own enumerable keys to rebuild from.
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(
      Object.entries(value).flatMap(([k, x]): [string, unknown][] => {
        if (k === "poster" || k === "thumb")
          return [[k, stored(k === "poster" ? IMAGE_POSTERS : IMAGE_THUMBS, x) ?? cached(x)]];
        if (k === "backdrop") {
          const thumb = "thumb" in value && value.thumb !== undefined ? undefined : stored(IMAGE_THUMBS, x);
          const pair: [string, unknown][] = thumb ? [["thumb", thumb]] : [];
          return [[k, stored(IMAGE_BACKDROPS, x) ?? cached(x)], ...pair];
        }
        if (k === "still") return [[k, cached(x)]];
        return [[k, localize(x)]];
      }),
    );
  };
  return localize;
};
// Precompressed siblings written by web/build.ts; brotli is only offered by
// browsers on https, so gzip covers plain-http LAN use.
const ENCODINGS: [string, string][] = [
  ["br", ".br"],
  ["gzip", ".gz"],
];

// JSON over the wire gets a validator, so an unchanged answer is a 304, and
// is compressed on the fly unless it is small enough that the header would
// eat the gain; streams and files are left alone.
const GZIP_MIN = 1400;
const gzipped = async (req: Request, res: Response): Promise<Response> => {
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
const acceptsEncoding = (req: Request, enc: string) =>
  (req.headers.get("accept-encoding") ?? "").split(",").some((e) => e.split(";")[0]?.trim() === enc);
// Method shorthand keeps the request parameter bivariant, so a handler typed
// for one route's params fits without an assertion.
type Handler = { fn(req: Request, server: Bun.Server<unknown>): Response | Promise<Response> }["fn"];
type Routes = Record<string, Handler | Partial<Record<string, Handler>>>;
const compressed = (routes: Routes): Routes => {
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
const titleOf = (route: string, path: string) => {
  const at = path.split("/");
  const seg = (name: string) => {
    const i = route.split("/").indexOf(`:${name}`);
    return i < 0 ? {} : { [`skoop.${name}`]: at[i] };
  };
  return { ...seg("imdb"), ...seg("key") };
};
// A <video> cannot send headers, so its URLs carry the playback's traceparent instead.
const parentOf = (req: Request) => {
  const carried = urlOf(req).searchParams.get("traceparent") ?? "";
  return TRACEPARENT.test(carried) && !req.headers.has("traceparent")
    ? new Headers({ traceparent: carried })
    : req.headers;
};
// Refusals made outside `respond` (the auth guard, OAuth) carry their reason
// only in the body: `{ error: "…" }` or `{ error: { message } }`.
const refusalOf = async (res: Response): Promise<string | undefined> => {
  if (res.status < 400 || res.status >= 500 || !res.headers.get("content-type")?.includes("json")) return undefined;
  const body: unknown = await res
    .clone()
    .json()
    .catch(() => undefined);
  const e = typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
  if (typeof e === "string") return e;
  return typeof e === "object" && e !== null && "message" in e && typeof e.message === "string" ? e.message : undefined;
};
const observed =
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
const observe = (routes: Routes): Routes =>
  Object.fromEntries(
    Object.entries(routes).map(([path, value]) => [
      path,
      typeof value === "function"
        ? observed(path, value)
        : Object.fromEntries(Object.entries(value).map(([m, h]) => [m, h && observed(path, h)])),
    ]),
  );

// A file the client is entitled to, or not-found when it is not on disk.
const served = (req: Request, path: string, cache: string, what: string, vary?: string): RA<Response> =>
  attemptAsync("api", fileResponse(req, path, { "Cache-Control": cache, ...(vary ? { Vary: vary } : {}) })).andThen(
    (r) => (r ? okAsync(r) : errAsync(missing(`no such ${what}`))),
  );

// A signed-in household's app, not a site: nothing here is for a search index.
const NO_ROBOTS = { "X-Robots-Tag": "noindex, nofollow" };
const ROBOTS_TXT = "User-agent: *\nDisallow: /\n";
// A year, the least HSTS preload lists accept; no `preload` since that is a
// one-way door for the domain and this is one host on it.
const HSTS = "max-age=31536000; includeSubDomains";

// Headers on the page. The policy names what the app is known to do: the
// theme snippet inline in index.html (by hash), hls.js's worker and
// MediaSource behind blob: URLs, subtitle bitmaps drawn to blob: and data:,
// and sonner's injected <style>. Everything else is this origin only. The
// stylesheet is announced in a Link header so a proxy that speaks Early
// Hints (103) can have the browser fetch it before this response arrives.
const pageHeaders = (indexHtml: string): Record<string, string> => {
  const inline = indexHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  const hash = inline ? ` 'sha256-${createHash("sha256").update(inline).digest("base64")}'` : "";
  // The built tag carries `crossorigin`; the hint must match it or the fetch is not reused.
  const css = indexHtml.match(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/)?.[1];
  return {
    ...NO_ROBOTS,
    ...(css ? { Link: `<${css}>; rel=preload; as=style; crossorigin` } : {}),
    "Cache-Control": "no-cache",
    "Content-Type": "text/html; charset=utf-8",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": [
      "default-src 'self'",
      `script-src 'self'${hash}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      // The wordmark's font is inlined (web/src/wordmark.css).
      "font-src 'self' data:",
      "media-src 'self' blob:",
      "worker-src blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join("; "),
  };
};

const body = <V>(req: Request, schema: v.GenericSchema<unknown, V>): RA<V> =>
  attemptAsync("api", req.json()).andThen(parse("api", schema));
const query = <V>(req: Request, schema: v.GenericSchema<unknown, V>): R<V> =>
  parse("api", schema)(Object.fromEntries(urlOf(req).searchParams));
const idOf = (raw: string): R<number> => parse("api", v.pipe(v.string(), v.transform(Number), v.integer()))(raw);
const imdbOf = (raw: string): R<MediaItem["imdbId"]> => parse("api", ImdbId)(raw);

const positive = v.pipe(v.number(), v.integer(), v.minValue(1));
const positiveParam = v.pipe(v.string(), v.transform(Number), positive);
const today = () => Temporal.Now.plainDateISO("UTC");

const Add = v.object({
  imdbId: ImdbId,
  seasons: v.optional(v.array(positive)),
  episode: v.optional(positive),
  replace: v.optional(v.boolean()),
  quality: v.optional(v.string()),
  client: v.optional(v.string()),
  release: v.optional(v.string()),
});
const NewFollow = v.object({
  imdbId: ImdbId,
  scope: v.string(),
  quality: v.optional(v.string()),
  client: v.optional(v.string()),
});
const IndexerName = v.pipe(v.string(), v.minLength(1), v.maxLength(40), v.regex(/^[a-z0-9][a-z0-9_-]*$/i));
const EnrichBody = v.object({
  dir: v.optional(v.pipe(v.string(), v.startsWith("/"))),
  downloadId: v.optional(positive),
  only: v.optional(v.array(v.string())),
  force: v.optional(v.boolean()),
});
// The same shape config.toml takes, tagged with the kind; `enabled` only on save.
const IndexerBody = v.object({ name: IndexerName, spec: IndexerSpec, enabled: v.optional(v.boolean(), true) });
const IndexerTestBody = v.object({ name: IndexerName, spec: v.optional(IndexerSpec) });
const IndexerPatch = v.object({ enabled: v.optional(v.boolean()), spec: v.optional(IndexerSpec) });
const TrackersBody = v.object({ trackers: Trackers });
const QualityBody = QualityOverlay;
const ClientsBody = v.object({ ...ClientsOverlay.entries, url: v.pipe(v.string(), v.trim(), v.url()) });
const Absolute = v.pipe(v.string(), v.trim(), v.check(isAbsolute, "an absolute path"));
const LibraryBody = v.partial(
  v.object({ movies: v.pipe(Absolute, v.transform(resolve)), series: v.pipe(Absolute, v.transform(resolve)) }),
);
// Kept as typed: a trailing slash means "inside this folder".
const DirsQuery = v.object({ path: Absolute });
const UserName = v.pipe(v.string(), v.minLength(1), v.maxLength(USER_NAME_MAX), v.regex(USER_NAME));
const Password = v.pipe(v.string(), v.minLength(PASSWORD_MIN));
const NewUser = v.object({ name: UserName, role: v.picklist(ROLES), password: Password });
const WatchReport = v.union([
  v.object({ position: v.pipe(v.number(), v.minValue(0)), duration: v.optional(v.pipe(v.number(), v.minValue(0))) }),
  v.object({ watched: v.boolean() }),
]);
// Short strings only: all of it goes into a log line.
const Said = v.pipe(v.string(), v.maxLength(300));
const PlaybackEvent = v.object({
  event: v.picklist(["start", "first_frame", "stall", "fallback", "error", "end"]),
  source: v.picklist(["direct", "hls"]),
  position: v.optional(v.pipe(v.number(), v.minValue(0))),
  ms: v.optional(v.pipe(v.number(), v.minValue(0))),
  code: v.optional(Said),
  message: v.optional(Said),
  video: v.optional(Said),
  audio: v.optional(Said),
  decoder: v.optional(Said),
});
const PLAYBACK_LEVEL: Record<T.PlaybackEvent["event"], Level> = {
  start: "info",
  first_frame: "info",
  stall: "warn",
  fallback: "warn",
  error: "error",
  end: "info",
};
const WatchMark = v.union([
  v.object({ watched: v.boolean(), season: v.optional(positive) }),
  v.object({ hidden: v.literal(true) }),
]);
const UserPatch = v.object({
  name: v.optional(UserName),
  role: v.optional(v.picklist(ROLES)),
  password: v.optional(Password),
});
const userView = (u: User): T.UserView => ({
  id: u.id,
  name: u.name,
  role: u.role,
  createdAt: u.createdAt.toString(),
});
type Grabbed = { download: Download } | { skipped: { want: string; reason: string } };
const wantLabel = (w: Want) => wantKey(w) ?? "movie";

// Every route below names the scope it needs; unlisted ones (/health, hooks,
// the page) are public. `/media` and `/events` are loaded by
// <video>/<img>/EventSource, which cannot send a header, so those also take
// `?access_token=` (RFC 6750 §2.3).

export const api = ({
  pl,
  db,
  config,
  probeCache: cacheFile,
  web: webFiles,
  images: pictures,
  afterHook,
  auth,
  version = "dev",
}: ApiDeps) => {
  const raw = channel();
  const localize = localizer(pictures);
  const respond = <V>(ra: RA<V>) => ra.match((value) => Response.json(localize(value)), failure);
  const sse = { ...raw, publish: (event: string, data: unknown) => raw.publish(event, localize(data)) };
  const auth_ = oauth({ db, config, ...auth, onDevicePending: (d) => sse.publish("device", d) });
  const probes = probeCache(ffprobe(), cacheFile);
  const state: { health: T.Health } = {
    health: { pid: process.pid, startedAt: Temporal.Now.instant().toString(), hooks: 0, watching: [] },
  };
  const health = (patch: Partial<T.Health>) => {
    state.health = { ...state.health, ...patch };
  };

  // Why a download failed lives in its events, not on the row.
  const reasonOf = (j: Download): string | undefined => {
    if (j.state !== "failed") return undefined;
    const last = listEvents(db, j.id)
      .unwrapOr([])
      .toReversed()
      .find((e) => /\.(failed|abandoned)$/.test(e.type));
    if (!last) return undefined;
    if (last.type === "download.abandoned") return "removed";
    const r = last.payload.reason;
    return typeof r === "string" ? r : last.type;
  };
  const rowOf = ({ download, item, torrent, subs }: DownloadView): T.DownloadRow => {
    const { resolution, source, codec, hdr } = parseRelease(download.release.title);
    return {
      ...download,
      item,
      torrent,
      subs,
      reason: reasonOf(download),
      quality: { resolution, source, codec, hdr },
    };
  };

  // A row starting or settling is the moment a run's numbers change; with
  // nobody watching there is nothing to push.
  const essential = new Set(pl.enrichers.filter((e) => e.essential).map((e) => e.name));
  const ping = () => sse.size() > 0 && publish();
  pl.watchEnrich({ onStart: ping, onRow: ping });
  const indexing = (rows: Enrichment[]): T.Indexing[] =>
    rows
      .filter((e) => essential.has(e.enricher) && (e.state === "pending" || e.state === "failed"))
      .map((e) => ({
        imdbId: e.imdbId,
        episodeKey: e.episodeKey,
        name: basename(e.path),
        state: e.state === "failed" ? "failed" : "pending",
        ratio: pl.inFlight().get(e.id),
        error: e.lastError ?? undefined,
      }));
  const extras = (rows: Enrichment[]): T.Pending[] =>
    rows
      .filter((e) => !essential.has(e.enricher) && e.state === "pending")
      .map((e) => ({ imdbId: e.imdbId, name: basename(e.path), enricher: e.enricher }));
  // Runs and downloads still going, and those that settled within the week: the
  // web shows nothing older, so the snapshot stops growing with the history.
  const RECENT = Temporal.Duration.from({ hours: 24 * 7 });
  const recentDownloads = (rows: Download[]) => {
    const since = Temporal.Now.instant().subtract(RECENT);
    return rows.filter(
      (download) =>
        download.state === "downloading" ||
        download.state === "imported" ||
        Temporal.Instant.compare(download.updatedAt, since) >= 0,
    );
  };
  const runs = (rows: Enrichment[]): R<T.RunView[]> =>
    listRuns(db).map((all) => {
      const since = Temporal.Now.instant().subtract(RECENT).toString();
      return runViews(all, rows, pl.inFlight(), essential).filter(
        (r) => r.pending + r.waiting > 0 || r.updatedAt >= since,
      );
    });

  const snapshot = (): RA<T.Snapshot> =>
    lift(listDownloads(db))
      .map(recentDownloads)
      .andThen(pl.views)
      .andThen((rows) =>
        ResultAsync.combine([lift(listFollows(db)), lift(listEnrichments(db))]).andThen(([follows, enrichments]) =>
          lift(runs(enrichments)).map((views) => ({
            daemon: state.health,
            seedRatio: config.handoff.seed_ratio,
            players: pl.players,
            languages: config.enrich.subtitles.languages,
            sdh: config.enrich.subtitles.sdh,
            enrichers: pl.enrichers.map((e) => e.name),
            follows,
            downloads: rows.map(rowOf),
            indexing: indexing(enrichments),
            pending: extras(enrichments),
            runs: views,
          })),
        ),
      );

  // The run as the snapshot will show it, right after it was made.
  const runView = (id: number): RA<T.RunView | undefined> =>
    lift(listEnrichments(db)).andThen((rows) => lift(runs(rows)).map((rs) => rs.find((r) => r.id === id)));

  const download = (id: number): RA<Download> =>
    lift(getDownload(db, id)).andThen((j) => (j ? okAsync(j) : errAsync(missing(`no download ${id}`))));

  const downloadDetail = (id: number): RA<T.DownloadDetail> =>
    download(id)
      .andThen((j) => pl.views([j]))
      .andThen((rows) => {
        const [row] = rows;
        return row
          ? lift(listEvents(db, row.download.id)).map((events) => ({ ...rowOf(row), events }))
          : errAsync(missing(`no download ${id}`));
      });

  const item = (imdbId: MediaItem["imdbId"]): RA<MediaItem> =>
    pl.meta.get(imdbId).andThen((i) => (i ? okAsync(i) : errAsync(missing(`${imdbId} not found`))));

  const files = media(pl, item, probes);
  // Probing and episode counts run in the background; rows fill in over SSE.
  const scan = scanner(pl, db, probes, () => void library().map((rows) => sse.publish("library", rows)));
  const scanned = { started: false };
  const target = (p: { imdb: string; key: string }) =>
    ResultAsync.combine([lift(imdbOf(p.imdb)), lift(parse("api", Key)(p.key))]);

  // The facts `download` plans from, laid out for a season grid.
  const itemDetail = (imdbId: MediaItem["imdbId"]): RA<T.ItemDetail> =>
    item(imdbId).andThen((i) =>
      pl.facts(i).map(({ episodes: eps, have, active }) => {
        const isActive = (season: number, key: string) =>
          active.includes(null) || active.includes(key) || active.includes(seasonKey(season));
        const seasons = [...new Set(eps.map((e) => e.season))].toSorted((a, b) => a - b);
        return {
          item: i,
          owned: have.size > 0,
          profiles: pl.profiles({ item: i }),
          seasons: seasons.map((season) => ({
            season,
            episodes: eps
              .filter((e) => e.season === season)
              .map((e) => {
                const key = episodeKey(e.season, e.episode);
                return { ...e, key, owned: have.has(key), active: isActive(season, key) };
              }),
          })),
        };
      }),
    );

  // Watch state belongs to a person; a token without one (the CLI's) has none.
  const me = (c: Caller): RA<number> =>
    c.userId === undefined ? errAsync(fail("auth", "needs a signed-in user")) : okAsync(c.userId);
  const keysOnDisk = (imdbId: MediaItem["imdbId"], season?: number): RA<string[]> =>
    item(imdbId)
      .andThen((i) => filesOf(pl.lib, i))
      .map((fs) => fs.map((f) => f.key).filter((k) => season === undefined || k.startsWith(seasonKey(season))));
  const watchState = (userId: number): RA<T.WatchState> =>
    ResultAsync.combine([lift(listWatch(db, userId)), lift(listHidden(db, userId))]).andThen(([rows, hidden]) => {
      const shows = [...new Set(rows.filter((r) => r.key !== "movie").map((r) => r.imdbId))];
      return ResultAsync.combine(
        shows.map((id) =>
          keysOnDisk(id)
            .orElse(() => okAsync([]))
            .map(
              (owned) =>
                [
                  id,
                  nextUp(
                    owned,
                    rows.filter((r) => r.imdbId === id),
                  ),
                ] as const,
            ),
        ),
      ).map((pairs) => ({
        rows: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toString() })),
        next: Object.fromEntries(pairs.flatMap(([id, k]) => (k === undefined ? [] : [[id, k]]))),
        hidden: Object.fromEntries(hidden.map((h) => [h.imdbId, h.hiddenAt.toString()])),
      }));
    });

  const search = (q: string, kind?: MediaItem["kind"]): RA<T.SearchHit[]> => {
    const { title } = splitQuery(q);
    return ResultAsync.combine([pl.meta.search(title, kind), libraryIds(pl.lib)]).map(([items, held]) =>
      items.map((i) => ({ ...i, inLibrary: held.has(i.imdbId) })),
    );
  };

  const candidates = (
    imdbId: MediaItem["imdbId"],
    o: { season?: number; episode?: number; quality?: string },
  ): RA<T.Candidates> =>
    item(imdbId).andThen((i) => {
      const want: Want = { item: i, season: o.season, episode: o.episode };
      return lift(pl.profileFor(want, o.quality)).andThen(({ name }) =>
        pl.search(want, o.quality).map((found) => ({
          quality: name,
          candidates: found.scored,
          outcomes: found.outcomes,
          reason: found.scored.every((s) => s.rejected) ? pl.emptyReason(found) : undefined,
        })),
      );
    });

  // ---- settings: indexers, trackers, health, users (owner) -----------------

  // Last live test per indexer in this process; a save or a Test refreshes it.
  const checks = new Map<string, T.IndexerView["check"]>();
  const testIndexer = (name: string, spec: T.IndexerSpec): RA<T.IndexerView["check"]> =>
    lift(defaultTrackers(config, db)).andThen((trackers) =>
      attemptAsync("api", indexerFrom(name, spec, trackers).test()).andTee((check) => checks.set(name, check)),
    );
  const indexerViews = (): RA<T.IndexerView[]> =>
    lift(indexerEntries(config, db)).map((entries) => entries.map((e) => ({ ...e, check: checks.get(e.name) })));
  const webIndexer = (name: string) =>
    lift(indexerEntries(config, db)).andThen((entries) => {
      const e = entries.find((x) => x.name === name);
      return !e
        ? errAsync(missing(`no indexer '${name}'`))
        : e.source === "config"
          ? errAsync(bad(`'${name}' comes from config.toml; edit it there`, "indexer_from_config", { name }))
          : okAsync(e);
    });
  const saveIndexer = (p: v.InferOutput<typeof IndexerBody>): RA<T.IndexerView> =>
    lift(indexerEntries(config, db)).andThen((entries) =>
      entries.some((e) => e.name === p.name && e.source === "config")
        ? errAsync(bad(`'${p.name}' is defined in config.toml`, "indexer_from_config", { name: p.name }))
        : lift(putIndexer(db, p.name, p.spec, p.enabled)).andThen((row) =>
            testIndexer(p.name, p.spec).map((check) => ({
              name: row.name,
              source: "web" as const,
              enabled: row.enabled,
              spec: row.spec,
              check,
            })),
          ),
    );

  const healthReport = (remote: boolean): RA<T.HealthReport> =>
    collectChecks({ config, db, daemonUp: true, remote }).map((all) => ({
      instance: {
        version,
        pid: process.pid,
        startedAt: state.health.startedAt,
        listen: config.daemon.listen,
        configFile: paths.configFile,
        dbFile: paths.db,
      },
      checks: all,
      at: Temporal.Now.instant().toString(),
    }));

  const trackersView = (): RA<T.TrackersView> =>
    lift(defaultTrackers(config, db)).map((trackers) => ({
      trackers,
      source: config.indexers.trackers.length ? "config" : "web",
    }));

  const libraryView_ = (): RA<T.LibraryView> => lift(libraryView(config, db));

  const qualityView_ = (): RA<T.QualityView> => lift(qualityView(config, db));
  // The whole web overlay at once. Ids taken by a builtin or config.toml are
  // refused rather than silently hidden; the default has to resolve against
  // what will be in force, so a `base` loop or a deleted default fails here.
  const saveQuality = (p: v.InferOutput<typeof QualityBody>): RA<T.QualityView> => {
    if (p.profile !== undefined && config.quality.profile !== undefined)
      return errAsync(bad("the default profile comes from config.toml; edit it there", "profile_from_config"));
    const taken = Object.keys(p.profiles).find((id) => id in BUILTIN || id in config.quality.profiles);
    if (taken)
      return errAsync(
        bad(
          `'${taken}' is a ${taken in BUILTIN ? "builtin" : "config.toml"} profile`,
          taken in BUILTIN ? "profile_is_builtin" : "profile_from_config_named",
          { name: taken },
        ),
      );
    const all = { ...p.profiles, ...config.quality.profiles };
    const unresolved = [...Object.keys(p.profiles), ...(p.profile === undefined ? [] : [p.profile])].find(
      (id) => !namedProfile(id, all),
    );
    if (unresolved)
      return errAsync(
        bad(`'${unresolved}' does not resolve: unknown name or a base loop`, "profile_unresolved", {
          name: unresolved,
        }),
      );
    return lift(putSetting(db, QUALITY_KEY, p)).andThen(qualityView_);
  };

  const clientsView_ = (): RA<T.ClientsView> => lift(clientsView(config, db));
  const lockedDownloads = () =>
    clientsView_().andThen((view) =>
      view.source === "config"
        ? errAsync(bad("the torrent client comes from config.toml; edit it there", "client_from_config"))
        : okAsync(view),
    );
  // An external client outranks builtin for every new download, so one that
  // does not answer is refused rather than saved.
  const saveClients = (p: v.InferOutput<typeof ClientsBody>): RA<T.ClientsView> =>
    lockedDownloads()
      .andThen(() => fromSafe(externalDownloader(p.kind, p).test()))
      .andThen((check) => (check.ok === false ? errAsync(bad(check.detail ?? `${p.kind} did not answer`)) : okAsync(p)))
      .andThen((spec) => lift(putSetting(db, CLIENTS_KEY, spec)))
      .andThen(clientsView_);

  // Created if missing (a bind mount is usually empty at first), then the
  // same writability test doctor runs. Locked roots say where to edit instead.
  const saveLibrary = (p: v.InferOutput<typeof LibraryBody>): RA<T.LibraryView> =>
    libraryView_().andThen((view) => {
      const keys = (["movies", "series"] as const).filter((k) => p[k] !== undefined);
      const locked = keys.find((k) => view[k].source === "env" || view[k].source === "config");
      if (locked)
        return errAsync(
          bad(
            `${locked} comes from ${view[locked].source === "env" ? `SKOOP_LIBRARY__${locked.toUpperCase()}` : "config.toml"}; edit it there`,
          ),
        );
      const next = { movies: p.movies ?? view.movies.path, series: p.series ?? view.series.path };
      const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
      if (inside(next.movies, next.series) || inside(next.series, next.movies))
        return errAsync(bad("movies and series need separate folders, not one inside the other", "roots_nested"));
      const usable = (dir: string) =>
        attemptAsync(
          "api",
          mkdir(dir, { recursive: true }).then(() => access(dir, constants.W_OK)),
        ).mapErr(() => bad(`${dir}: cannot create or not writable by the daemon`, "root_not_writable", { dir }));
      return traverse(keys, (k) => usable(next[k]))
        .andThen(() => lift(getSetting(db, LIBRARY_KEY, LibraryOverlay)))
        .andThen((saved) =>
          lift(putSetting(db, LIBRARY_KEY, { ...saved, ...Object.fromEntries(keys.map((k) => [k, next[k]])) })),
        )
        .andThen(libraryView_);
    });

  // "/media/Mo" lists /media/* starting with "Mo"; "/media/" lists all of it.
  // Directories only, dotfolders only when asked for; an unreadable parent is
  // an empty list, not an error.
  const dirs = (typed: string): Promise<T.DirsView> => {
    const path = resolve(typed);
    const [parent, prefix] = typed.endsWith("/") ? [path, ""] : [dirname(path), basename(path)];
    const shown = (name: string) =>
      name.toLowerCase().startsWith(prefix.toLowerCase()) && (prefix.startsWith(".") || !name.startsWith("."));
    return attemptAsync("api", stat(path))
      .match(
        (s) => s.isDirectory(),
        () => false,
      )
      .then((exists) =>
        attemptAsync("api", readdir(parent, { withFileTypes: true }))
          .unwrapOr([])
          .then((entries) => ({
            exists,
            dirs: entries
              .filter((e) => e.isDirectory() && shown(e.name))
              .map((e) => join(parent, e.name))
              .toSorted()
              .slice(0, 50),
          })),
      );
  };

  const user = (id: number): RA<User> =>
    lift(getUser(db, id)).andThen((u) => (u ? okAsync(u) : errAsync(missing(`no user ${id}`))));
  // The install must keep someone who can manage it.
  const keepsAnOwner = (id: number, nextRole?: T.UserView["role"]): RA<void> =>
    lift(listUsers(db)).andThen((all) => {
      const owners = all.filter((u) => u.role === "owner");
      const losing = owners.some((u) => u.id === id) && nextRole !== "owner";
      return losing && owners.length === 1
        ? errAsync(bad("the last owner cannot be removed or demoted", "last_owner"))
        : okAsync();
    });
  const hashed = (password: string | undefined): RA<string | undefined> =>
    password === undefined ? okAsync(undefined) : attemptAsync("api", hashPassword(password));

  const add = (r: v.InferOutput<typeof Add>): RA<T.AddResult> =>
    item(r.imdbId).andThen((i) =>
      pl
        .facts(i)
        .map((facts) =>
          planWants({
            item: i,
            ...facts,
            seasons: r.seasons,
            episode: r.episode,
            replace: r.replace === true,
            today: today(),
          }),
        )
        .andThen(({ wants, notes }) =>
          traverse(wants, (w) =>
            pl
              .grab(w, {
                quality: r.quality,
                client: r.client,
                replace: r.replace,
                release: r.release,
                by: { via: "web" },
              })
              .map((res): Grabbed =>
                "download" in res
                  ? { download: res.download }
                  : { skipped: { want: wantLabel(w), reason: res.reason } },
              ),
          ).map((results) => ({
            downloads: results.flatMap((x) => ("download" in x ? [x.download] : [])),
            skipped: results.flatMap((x) => ("skipped" in x ? [x.skipped] : [])),
            notes,
          })),
        ),
    );

  // Titles imported outside skoop have no `items` row; rows cached before a
  // field existed lack it; images stored before a format was encoded here
  // lack files. All are re-read from the providers once per daemon lifetime,
  // in the background, and the new listing announced over SSE.
  const refreshed = new Set<MediaItem["imdbId"]>();
  const refresh = (rows: T.LibraryRow[]) => {
    const scored = config.metadata.omdb !== undefined || config.metadata.mdblist !== undefined;
    const stale = async (r: T.LibraryRow) =>
      r.item === undefined ||
      r.item.poster === undefined ||
      (config.metadata.tmdb !== undefined && r.item.thumb === undefined) ||
      r.item.ratings === undefined ||
      r.item.genres === undefined ||
      r.item.cast === undefined ||
      (scored && (r.item.ratings.rottenTomatoes === undefined || r.item.ratings.imdb === undefined)) ||
      !(await pictures.complete(r.item));
    void (async () => {
      const fresh = rows.filter((r) => !refreshed.has(r.imdbId));
      const flags = await Promise.all(fresh.map(stale));
      const todo = fresh.filter((_, i) => flags[i]);
      if (todo.length === 0) return;
      for (const r of todo) refreshed.add(r.imdbId);
      await traverse(todo, (r) =>
        pl.meta.fresh(r.imdbId, r.kind).orElse((f) => (log.failure(f), okAsync(undefined))),
      ).andThen(() => library().map((all) => sse.publish("library", all)));
    })();
  };

  // Enrichment rows carry the title they belong to, so their state joins by
  // imdb id whether the file came through a download or a backfill.
  const enrichByTitle = () => {
    const subs = new Map<string, T.SubsSummary>();
    const waiting = new Map<string, number>();
    for (const e of listEnrichments(db).unwrapOr([])) {
      if (essential.has(e.enricher)) {
        if (e.state === "pending" || e.state === "failed") waiting.set(e.imdbId, (waiting.get(e.imdbId) ?? 0) + 1);
        continue;
      }
      if (e.enricher !== "subtitles") continue;
      const s = subs.get(e.imdbId) ?? { done: 0, pending: 0, failed: 0 };
      if (e.state === "done" || e.state === "skipped") s.done += 1;
      else if (e.state === "pending") s.pending += 1;
      else s.failed += 1;
      subs.set(e.imdbId, s);
    }
    return { subs, waiting };
  };

  const library = (): RA<T.LibraryRow[]> =>
    libraryEntries(pl.lib).map((entries) => {
      const { subs, waiting } = enrichByTitle();
      return entries.map((e) => ({
        ...e,
        indexing: waiting.get(e.imdbId),
        item: getItem(db, e.imdbId).unwrapOr(undefined),
        subs: subs.get(e.imdbId),
        ...scan.get(e.imdbId),
      }));
    });

  const follow = (r: v.InferOutput<typeof NewFollow>) =>
    lift(parseScope(r.scope)).andThen((scope) =>
      item(r.imdbId).andThen((i) => pl.follow(i, scope, { quality: r.quality, client: r.client })),
    );

  const followById = (id: number) =>
    lift(getFollow(db, id)).andThen((f) => (f ? okAsync(f) : errAsync(missing(`no follow ${id}`))));

  const publish = () => void snapshot().match((s) => sse.publish("status", s), log.failure);
  const cast = caster({
    base: (address) => ownOrigin(config, address),
    token: (origin, userId) => auth_.mediaToken(origin, { userId }),
    appId: () => config.cast.app_id,
    file: (imdbId, key) =>
      lift(imdbOf(imdbId))
        .andThen(files.files)
        .andThen((fs) => {
          const f = fs.find((x) => x.key === key);
          return f ? okAsync(f) : errAsync(missing(`no ${key} for ${imdbId}`));
        }),
    poster: (imdbId) => {
      const name = imdbOf(imdbId)
        .andThen((id) => getItem(db, id))
        .unwrapOr(undefined)?.poster;
      return name && STORED_NAME.test(name) ? `${IMAGES}/${IMAGE_POSTERS}/${name}` : undefined;
    },
    publish: (s) => sse.publish("cast", s),
    watched: () => sse.size() > 0,
    // The TV app browses for this; `url` is only there when a proxy fronts the daemon,
    // since the A record already says where the daemon itself listens.
    advert: (() => {
      const short = hostname().split(".")[0] ?? "skoop";
      const front = config.daemon.origins ? publicUrl(config) : undefined;
      const reachable = front !== undefined && !LOOPBACK_HOST.test(new URL(front).hostname);
      return {
        service: "_skoop._tcp.local",
        instance: short,
        port: listenPort(config),
        txt: { name: short, ...(reachable ? { url: front } : {}) },
        addresses: lanAddresses,
      };
    })(),
    style: {
      get: (id) => getSetting(db, castStyleKey(id), CastStyle).unwrapOr(undefined),
      put: (id, s) => putSetting(db, castStyleKey(id), s).mapErr(log.failure),
    },
  });
  // Torrent and enrichment progress are not events; while a tab is open and
  // something is moving, push a fresh snapshot every few seconds.
  const tick = setInterval(() => {
    if (sse.size() === 0) return;
    if (pl.inFlight().size > 0) return publish();
    listDownloads(db, ["downloading"]).match((downloads) => downloads.length && publish(), log.failure);
  }, 3_000);

  // POST /hooks/<client>/<torrent-id>/<downloaded|seeded>: a nudge from a
  // client hook script. Nothing in it is trusted; the pipeline re-reads the
  // client over RPC.
  const hook = (req: BunRequest<"/hooks/:client/:torrent/:event">, server: Bun.Server<unknown>) => {
    const [client, torrent, event] = [req.params.client, req.params.torrent, req.params.event].map(decodeURIComponent);
    const from = server.requestIP(req)?.address;
    if (!client || !torrent || !event || !isHookEvent(event)) {
      log.warn("hook rejected: expected /hooks/<client>/<id>/<downloaded|seeded>", { path: urlOf(req).pathname, from });
      return new Response("bad hook", { status: 400 });
    }
    annotate({ "skoop.client": client, "skoop.torrent": torrent, "skoop.hook": event });
    log.debug("hook", { client, torrent, event, from });
    return pl.onHook(client, torrent, event).match(
      (matched) => {
        annotate({ "skoop.download": matched?.id });
        health({
          hooks: state.health.hooks + 1,
          lastHook: { at: Temporal.Now.instant().toString(), client, torrent, event, download: matched?.id },
        });
        // A matched hook shows up as its `hook.*` event; only the miss needs a line.
        if (!matched) log.warn("hook ignored: no download for this torrent", { client, torrent, event, from });
        afterHook?.();
        return Response.json({ download: matched ?? null });
      },
      (f) => {
        afterHook?.();
        // Plain text for the hook script's own log; the request wrapper logs the cause.
        const res = new Response(`${f.scope}: ${f.message}`, { status: 500 });
        failures.set(res, f);
        return res;
      },
    );
  };

  // The web app is a handful of files, held in memory (they are inside the
  // binary; readFileSync reaches there, stat does not). It routes
  // client-side: a path with no extension gets the page, which must be
  // revalidated on every load (it names hashed assets) or an update ships to
  // nobody. Everything else is one of its files or a 404.
  const web =
    webFiles && "index.html" in webFiles
      ? Object.fromEntries(
          Object.entries(webFiles).map(([name, path]) => {
            const bytes = readFileSync(path);
            const etag = `W/"${createHash("sha256").update(bytes).digest("base64url").slice(0, 16)}"`;
            return [name, { bytes, etag, type: Bun.file(path).type }];
          }),
        )
      : undefined;
  const headersOfPage = pageHeaders(web?.["index.html"]?.bytes.toString() ?? "");
  // Only over TLS: HSTS on a plain-http origin is ignored, and a LAN address
  // reached both ways must not be told to stop answering on http.
  const hsts = (req: Request): Record<string, string> =>
    originOf(req, config.daemon.origins !== undefined).startsWith("https:")
      ? { "Strict-Transport-Security": HSTS }
      : {};
  const serve = (req: Request, name: string, headers: Record<string, string>) => {
    const file = web?.[name];
    if (!file) return undefined;
    const h = { "Content-Type": file.type, ...headers, ETag: file.etag };
    const fresh = (req.headers.get("if-none-match") ?? "").split(",").some((t) => t.trim() === file.etag);
    return fresh ? new Response(null, { status: 304, headers: h }) : new Response(file.bytes, { headers: h });
  };
  const asset = (req: Request, name: string): Response | undefined => {
    const type = web?.[name]?.type;
    if (!type) return undefined;
    // Asset names carry a content hash, so they can be cached forever.
    const headers = { ...NO_ROBOTS, "Cache-Control": IMMUTABLE, Vary: "Accept-Encoding" };
    const encoded = ENCODINGS.filter(([enc]) => acceptsEncoding(req, enc))
      .map(([enc, ext]) => serve(req, name + ext, { ...headers, "Content-Encoding": enc, "Content-Type": type }))
      .find((r) => r);
    return encoded ?? serve(req, name, headers);
  };
  const fallback = async (req: Request): Promise<Response> => {
    const { pathname } = urlOf(req);
    if (web !== undefined && req.method === "GET") {
      const found =
        extname(pathname) === ""
          ? serve(req, "index.html", { ...headersOfPage, ...hsts(req) })
          : asset(req, pathname.slice(1));
      if (found) return found;
    }
    return new Response("not found", { status: 404 });
  };

  const routes = {
    "/health": () => Response.json(state.health),
    "/robots.txt": () =>
      new Response(ROBOTS_TXT, {
        headers: {
          ...NO_ROBOTS,
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
        },
      }),
    "/hooks/:client/:torrent/:event": { POST: hook },
    "/api/status": { GET: auth_.guard("library:read", () => respond(snapshot())) },
    "/api/downloads": {
      POST: auth_.guard("downloads:write", (req: Request) => respond(body(req, Add).andThen(add).andTee(publish))),
    },
    "/api/downloads/:id": {
      GET: auth_.guard("library:read", (req: BunRequest<"/api/downloads/:id">) =>
        respond(lift(idOf(req.params.id)).andThen(downloadDetail)),
      ),
      DELETE: auth_.guard("downloads:write", (req: BunRequest<"/api/downloads/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) => pl.abandon(j, !urlOf(req).searchParams.has("keepFiles")))
            .andTee(publish),
        ),
      ),
      PATCH: auth_.guard("downloads:write", (req: BunRequest<"/api/downloads/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) =>
              j.state !== "downloading"
                ? errAsync(
                    bad(`download ${j.id} is ${j.state}, not downloading`, "download_not_downloading", {
                      id: j.id,
                      state: j.state,
                    }),
                  )
                : body(req, v.object({ paused: v.boolean() })).andThen((p) => pl.pause(j, p.paused)),
            )
            .andTee(publish),
        ),
      ),
    },
    "/api/downloads/:id/enrich": {
      POST: auth_.guard("downloads:write", (req: BunRequest<"/api/downloads/:id/enrich">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) => lift(listEnrichments(db, { downloadId: j.id, state: "pending" })))
            .andThen(pl.enrich)
            .andTee(publish),
        ),
      ),
    },
    // The player asks for this when it meets a file without its essential
    // enrichments; the rows run now, ahead of any backlog, and the snapshot
    // carries their progress. Already running is not an error. A file whose
    // rows are all queued keeps them where they are: the player asks every
    // time it opens the file, and each ask must not be a new run.
    "/api/items/:imdb/index/:key": {
      POST: auth_.guard("library:read", (req: BunRequest<"/api/items/:imdb/index/:key">) =>
        respond(
          target(req.params)
            .andThen(([id, key]) => ResultAsync.combine([item(id), files.path(id, key)]))
            .andThen(([i, path]) => {
              const have = listEnrichments(db, { pathPrefix: path })
                .unwrapOr([])
                .filter((r) => r.path === path && essential.has(r.enricher));
              const queued = have.filter((r) => r.state === "pending");
              if (queued.length === essential.size) return okAsync(queued);
              const rows: NewEnrichment[] = [...essential].map((enricher) => ({
                downloadId: null,
                enricher,
                path,
                originalName: basename(path),
                releaseName: basename(path, extname(path)),
                imdbId: i.imdbId,
                episodeKey: null,
              }));
              const key = req.params.key === "movie" ? null : req.params.key;
              return lift(
                enqueue(
                  db,
                  { kind: "reindex", label: runLabel({ imdbId: i.imdbId, episodeKey: key }, i), downloadId: null },
                  rows,
                ),
              ).map((q) => q.rows.filter((r) => r.state === "pending"));
            })
            .map((pending) => {
              const fresh = pending.filter((r) => !pl.claimed(r.id));
              if (fresh.length) void pl.enrich(fresh);
              publish();
              return { queued: fresh.length };
            }),
        ),
      ),
    },
    // `skoop library enrich` when the daemon is up: the rows run here, so nothing
    // races reconcile on one file. `dir` is checked against the library
    // roots in the pipeline; the response is what the snapshot will show.
    "/api/enrich": {
      POST: auth_.guard("downloads:write", (req: Request) =>
        respond(
          body(req, EnrichBody)
            .andThen((r) => pl.queueEnrich(r).mapErr((f) => (f.scope === "enrich" ? bad(f.message) : f)))
            .andThen(({ run, rows, skipped }) => {
              const fresh = rows.filter((r) => !pl.claimed(r.id));
              if (fresh.length) void pl.enrich(fresh);
              publish();
              return (run ? runView(run.id) : okAsync(undefined)).map((view): T.Enriched => ({
                run: view,
                queued: fresh.length,
                skipped,
              }));
            }),
        ),
      ),
    },
    "/api/process": { POST: auth_.guard("downloads:write", () => respond(pl.processAll().andTee(publish))) },
    // Images take the media scope and a query token too: a Cast receiver
    // shows the poster from a URL it cannot add a header to.
    ...Object.fromEntries(
      ([IMAGE_POSTERS, IMAGE_BACKDROPS, IMAGE_THUMBS] as const).map((store) => [
        `${IMAGES}/${store}/:name`,
        {
          GET: auth_.guard(
            "media:read",
            (req: BunRequest<`${typeof IMAGES}/${typeof store}/:name`>) =>
              pictures
                .path(store, req.params.name, acceptedImages(req))
                .andThen((path) => served(req, path, IMAGE_HEADERS, "image", "Accept"))
                .match((r) => r, failure),
            { query: true },
          ),
        },
      ]),
    ),
    [`${IMAGES}/${IMAGE_CACHE}/:key`]: {
      GET: auth_.guard(
        "media:read",
        (req: BunRequest<`${typeof IMAGES}/${typeof IMAGE_CACHE}/:key`>) =>
          pictures
            .cachedPath(req.params.key, acceptedImages(req))
            .andThen((path) => served(req, path, IMAGE_HEADERS, "image", "Accept"))
            .match((r) => r, failure),
        { query: true },
      ),
    },
    // The builtin torrent engine lives in this process; other processes'
    // `builtin` adapter is a client of these three routes.
    "/api/client/torrents": {
      GET: auth_.guard("torrents", () => respond(pl.downloader("builtin").andThen((d) => d.list()))),
      POST: auth_.guard("torrents", (req: Request) =>
        respond(
          body(req, ClientAdd).andThen((b) =>
            pl.downloader("builtin").andThen((d) => d.add(b.release, b).map((clientId) => ({ clientId }))),
          ),
        ),
      ),
    },
    "/api/client/torrents/:id": {
      DELETE: auth_.guard("torrents", (req: BunRequest<"/api/client/torrents/:id">) =>
        respond(
          pl
            .downloader("builtin")
            .andThen((d) => d.remove(decodeURIComponent(req.params.id), !urlOf(req).searchParams.has("keepFiles")))
            .map(() => ({ removed: true })),
        ),
      ),
    },
    "/api/search": {
      GET: auth_.guard("library:read", (req: Request) =>
        respond(
          lift(query(req, v.object({ q: v.pipe(v.string(), v.minLength(1)), kind: v.optional(Kind) }))).andThen((p) =>
            search(p.q, p.kind),
          ),
        ),
      ),
    },
    "/api/items/:imdb": {
      GET: auth_.guard("library:read", (req: BunRequest<"/api/items/:imdb">) =>
        respond(lift(imdbOf(req.params.imdb)).andThen(itemDetail)),
      ),
      DELETE: auth_.guard("library:write", (req: BunRequest<"/api/items/:imdb">) =>
        respond(
          lift(imdbOf(req.params.imdb))
            .andThen(item)
            .andThen(pl.deleteTitle)
            .andTee(() => {
              publish();
              void library().map((rows) => sse.publish("library", rows));
            }),
        ),
      ),
    },
    "/api/items/:imdb/files": {
      GET: auth_.guard("library:read", (req: BunRequest<"/api/items/:imdb/files">) =>
        respond(lift(imdbOf(req.params.imdb)).andThen(files.files)),
      ),
    },
    "/media/:imdb/:key/file": {
      GET: auth_.guard(
        "media:read",
        (req: BunRequest<"/media/:imdb/:key/file">) =>
          passthrough(
            target(req.params).andThen(([id, key]) => files.file(id, key, urlOf(req).searchParams.has("download"))),
          ),
        { query: true },
      ),
    },
    "/media/:imdb/:key/trickplay/:n": {
      GET: auth_.guard(
        "media:read",
        (req: BunRequest<"/media/:imdb/:key/trickplay/:n">) =>
          passthrough(
            target(req.params)
              .andThen(([id, key]) =>
                /^\d+$/.test(req.params.n)
                  ? files.sheet(id, key, Number(req.params.n))
                  : errAsync(fail("not-found", `sheet index expected, got ${req.params.n}`)),
              )
              .andThen((path) => served(req, path, SHEET_CACHE, "sheet")),
          ),
        { query: true },
      ),
    },
    "/media/:imdb/:key/hls/:name": {
      GET: auth_.guard(
        "media:read",
        (req: BunRequest<"/media/:imdb/:key/hls/:name">) =>
          passthrough(
            ResultAsync.combine([
              target(req.params),
              lift(parse("api", HlsName)(req.params.name)),
              lift(query(req, HlsQuery)),
            ]).andThen(([[id, key], name, o]) => {
              if (name === "master.m3u8") return files.master(id, key, o);
              if (name === "index.m3u8") return files.playlist(id, key, o);
              if (name === "init.mp4") return files.init(id, key, o);
              const from = Number(/^bytes=(\d+)-$/.exec(req.headers.get("range") ?? "")?.[1] ?? 0);
              return files.segment(id, key, o, Number.parseInt(name, 10), req.signal, from);
            }),
          ),
        { query: true },
      ),
    },
    "/media/:imdb/:key/hls/subs/:id/:name": {
      GET: auth_.guard(
        "media:read",
        (req: BunRequest<"/media/:imdb/:key/hls/subs/:id/:name">) =>
          passthrough(
            ResultAsync.combine([
              target(req.params),
              lift(parse("api", SubId)(req.params.id)),
              lift(parse("api", SubName)(req.params.name)),
              lift(query(req, HlsQuery)),
            ]).andThen(([[id, key], sub, name, o]) =>
              name === "index.m3u8"
                ? files.subtitlePlaylist(id, key, sub, o)
                : files.subtitleSegment(id, key, sub, Number.parseInt(name, 10), req.signal),
            ),
          ),
        { query: true },
      ),
    },
    "/media/:imdb/:key/subs/:id": {
      GET: auth_.guard(
        "media:read",
        (req: BunRequest<"/media/:imdb/:key/subs/:id">) =>
          passthrough(
            target(req.params).andThen(([id, key]) =>
              lift(query(req, Window)).andThen((w) => files.subtitle(id, key, req.params.id, w, req.signal)),
            ),
          ),
        { query: true },
      ),
    },
    // A viewer's timing nudge, kept with the file: any viewer may set it.
    "/media/:imdb/:key/subs/:id/offset": {
      PUT: auth_.guard("watch", (req: BunRequest<"/media/:imdb/:key/subs/:id/offset">) =>
        respond(
          ResultAsync.combine([target(req.params), lift(parse("api", SubId)(req.params.id)), body(req, Nudge)]).andThen(
            ([[id, key], sub, nudge]) => files.nudge(id, key, sub, nudge.seconds),
          ),
        ),
      ),
    },
    "/api/items/:imdb/episodes/:key": {
      DELETE: auth_.guard("library:write", (req: BunRequest<"/api/items/:imdb/episodes/:key">) =>
        respond(
          lift(imdbOf(req.params.imdb))
            .andThen(item)
            .andThen((i) =>
              /^S\d+E\d+$/.test(req.params.key)
                ? pl.deleteEpisode(i, req.params.key)
                : errAsync(bad(`episode key like S01E02 expected, got ${req.params.key}`)),
            )
            .andTee(publish),
        ),
      ),
    },
    "/api/items/:imdb/play": {
      GET: auth_.guard("library:read", (req: BunRequest<"/api/items/:imdb/play">) =>
        respond(lift(imdbOf(req.params.imdb)).andThen(item).andThen(pl.locate)),
      ),
    },
    "/api/items/:imdb/candidates": {
      GET: auth_.guard("library:read", (req: BunRequest<"/api/items/:imdb/candidates">) =>
        respond(
          lift(imdbOf(req.params.imdb)).andThen((id) =>
            lift(
              query(
                req,
                v.object({
                  season: v.optional(positiveParam),
                  episode: v.optional(positiveParam),
                  quality: v.optional(v.string()),
                }),
              ),
            ).andThen((p) => candidates(id, p)),
          ),
        ),
      ),
    },
    "/api/library": {
      GET: auth_.guard("library:read", () =>
        respond(
          library().andTee((rows) => {
            refresh(rows);
            if (!scanned.started) {
              scanned.started = true;
              void scan.run();
            }
          }),
        ),
      ),
    },
    "/api/follows": {
      GET: auth_.guard("library:read", () => respond(lift(listFollows(db)))),
      POST: auth_.guard("follows:write", (req: Request) =>
        respond(body(req, NewFollow).andThen(follow).andTee(publish)),
      ),
    },
    "/api/follows/:id": {
      PATCH: auth_.guard("follows:write", (req: BunRequest<"/api/follows/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(followById)
            .andThen((f) =>
              body(req, v.object({ state: FollowState })).andThen((p) =>
                lift(updateFollow(db, f.id, { state: p.state })),
              ),
            )
            .andTee(publish),
        ),
      ),
      DELETE: auth_.guard("follows:write", (req: BunRequest<"/api/follows/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(followById)
            .andThen((f) => lift(deleteFollow(db, f.id)))
            .andTee(publish)
            .map((deleted) => ({ deleted })),
        ),
      ),
    },
    // Who the token belongs to; a TV shows it on its settings screen.
    "/api/me": {
      GET: auth_.guard("account", (_req, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(getUser(db, id)))
            .andThen((u) => (u ? okAsync({ name: u.name, role: u.role }) : errAsync(missing("no such user")))),
        ),
      ),
    },
    // The signed-in user's own choices; a partial body changes only the keys it names.
    "/api/me/prefs": {
      GET: auth_.guard("account", (_req, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(getUser(db, id)))
            .map((u) => u?.prefs ?? {}),
        ),
      ),
      PATCH: auth_.guard("account", (req: Request, _srv, caller) =>
        respond(
          ResultAsync.combine([me(caller), body(req, v.partial(UserPrefs))]).andThen(([id, patch]) =>
            lift(getUser(db, id)).andThen((u) =>
              u
                ? lift(updateUser(db, id, { prefs: { ...u.prefs, ...patch } })).map((r) => r.prefs)
                : errAsync(fail("not-found", `no user ${id}`)),
            ),
          ),
        ),
      ),
    },
    // TVs signed in as this user. Revoking one takes effect at its next token
    // refresh, within auth.access_minutes.
    "/api/me/devices": {
      GET: auth_.guard("account", (_req, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(listDeviceSessions(db, id, CLIENTS.tv.id)))
            .map((rows) =>
              rows.map((r): T.DeviceSessionView => ({
                family: r.family,
                device: r.device,
                lastActive: r.lastActive.toString(),
              })),
            ),
        ),
      ),
    },
    "/api/me/devices/:family": {
      DELETE: auth_.guard("account", (req: BunRequest<"/api/me/devices/:family">, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(revokeOwnFamily(db, id, decodeURIComponent(req.params.family))))
            .andThen((done) => (done ? okAsync({ ok: true }) : errAsync(fail("not-found", "no such device")))),
        ),
      ),
    },
    "/api/watch": {
      GET: auth_.guard("watch", (_req, _srv, caller) => respond(me(caller).andThen(watchState))),
    },
    "/api/watch/:imdb": {
      PUT: auth_.guard("watch", (req: BunRequest<"/api/watch/:imdb">, _srv, caller) =>
        respond(
          ResultAsync.combine([me(caller), lift(imdbOf(req.params.imdb)), body(req, WatchMark)])
            .andThen(([userId, id, m]) =>
              "hidden" in m
                ? lift(hideWatch(db, userId, id))
                : keysOnDisk(id, m.season).andThen((keys) => lift(setWatched(db, userId, id, keys, m.watched))),
            )
            .map(() => ({})),
        ),
      ),
    },
    "/api/watch/:imdb/:key": {
      PUT: auth_.guard("watch", (req: BunRequest<"/api/watch/:imdb/:key">, _srv, caller) =>
        respond(
          ResultAsync.combine([me(caller), target(req.params), body(req, WatchReport)])
            .andThen(([userId, [id, key], r]) =>
              "watched" in r
                ? lift(setWatched(db, userId, id, [key], r.watched))
                : lift(putProgress(db, userId, id, key, r.position, r.duration)),
            )
            .map(() => ({})),
        ),
      ),
    },
    "/api/playback/:imdb/:key": {
      POST: auth_.guard("watch", (req: BunRequest<"/api/playback/:imdb/:key">) =>
        respond(
          ResultAsync.combine([target(req.params), body(req, PlaybackEvent)]).map(([[imdb, key], e]) => {
            // Once per playback: a primary-key read, so the session reads as a title, not an id.
            const title =
              e.event === "start"
                ? getItem(db, imdb)
                    .map((i) => i?.title)
                    .unwrapOr(undefined)
                : undefined;
            log[PLAYBACK_LEVEL[e.event]](`playback ${e.event}`, { imdb, key, title, ...e });
            return {};
          }),
        ),
      ),
    },
    "/api/indexers": {
      GET: auth_.guard("settings:read", () => respond(indexerViews())),
      POST: auth_.guard("settings:write", (req: Request) => respond(body(req, IndexerBody).andThen(saveIndexer))),
    },
    // A form being filled in (spec given) or a saved one by name.
    "/api/indexers/test": {
      POST: auth_.guard("settings:write", (req: Request) =>
        respond(
          body(req, IndexerTestBody).andThen((p) =>
            p.spec
              ? testIndexer(p.name, p.spec)
              : lift(indexerEntries(config, db)).andThen((entries) => {
                  const e = entries.find((x) => x.name === p.name);
                  return e ? testIndexer(e.name, e.spec) : errAsync(missing(`no indexer '${p.name}'`));
                }),
          ),
        ),
      ),
    },
    "/api/indexers/:name": {
      PATCH: auth_.guard("settings:write", (req: BunRequest<"/api/indexers/:name">) =>
        respond(
          webIndexer(req.params.name).andThen((e) =>
            body(req, IndexerPatch).andThen((p) =>
              p.spec
                ? saveIndexer({ name: e.name, spec: p.spec, enabled: p.enabled ?? e.enabled })
                : lift(setIndexerEnabled(db, e.name, p.enabled ?? e.enabled)).map((row): T.IndexerView => ({
                    ...e,
                    enabled: row?.enabled ?? e.enabled,
                    check: checks.get(e.name),
                  })),
            ),
          ),
        ),
      ),
      DELETE: auth_.guard("settings:write", (req: BunRequest<"/api/indexers/:name">) =>
        respond(
          webIndexer(req.params.name)
            .andThen((e) => lift(deleteIndexer(db, e.name)))
            .map((deleted) => ({ deleted })),
        ),
      ),
    },
    // `source` says where the list in force comes from; a list in config.toml is read-only here.
    "/api/settings/trackers": {
      GET: auth_.guard("settings:read", () => respond(trackersView())),
      PUT: auth_.guard("settings:write", (req: Request) =>
        respond(
          body(req, TrackersBody)
            .andThen((p) =>
              config.indexers.trackers.length
                ? errAsync(bad("trackers come from config.toml; edit them there", "trackers_from_config"))
                : lift(p.trackers.length ? putSetting(db, TRACKERS_KEY, p.trackers) : deleteSetting(db, TRACKERS_KEY)),
            )
            .andThen(trackersView),
        ),
      ),
    },
    // The external torrent client; none saved means builtin takes everything.
    "/api/settings/clients": {
      GET: auth_.guard("settings:read", () => respond(clientsView_())),
      PUT: auth_.guard("settings:write", (req: Request) => respond(body(req, ClientsBody).andThen(saveClients))),
      DELETE: auth_.guard("settings:write", () =>
        respond(
          lockedDownloads()
            .andThen(() => lift(deleteSetting(db, CLIENTS_KEY)))
            .andThen(clientsView_),
        ),
      ),
    },
    "/api/settings/quality": {
      GET: auth_.guard("settings:read", () => respond(qualityView_())),
      PUT: auth_.guard("settings:write", (req: Request) => respond(body(req, QualityBody).andThen(saveQuality))),
    },
    "/api/settings/library": {
      GET: auth_.guard("settings:read", () => respond(libraryView_())),
      PUT: auth_.guard("settings:write", (req: Request) => respond(body(req, LibraryBody).andThen(saveLibrary))),
    },
    // Browsing the host's folders is the owner's business, like setting them.
    "/api/settings/library/dirs": {
      GET: auth_.guard("settings:write", (req: Request) =>
        respond(lift(query(req, DirsQuery)).andThen((q) => fromSafe(dirs(q.path)))),
      ),
    },
    // Local checks only unless ?remote: those call every configured service.
    "/api/health": {
      GET: auth_.guard("settings:read", (req: Request) => respond(healthReport(urlOf(req).searchParams.has("remote")))),
    },
    "/api/users": {
      GET: auth_.guard("users:read", () => respond(lift(listUsers(db)).map((all) => all.map(userView)))),
      POST: auth_.guard("users:write", (req: Request) =>
        respond(
          body(req, NewUser).andThen((p) =>
            attemptAsync("api", hashPassword(p.password))
              .andThen((passwordHash) => lift(createUser(db, { name: p.name, role: p.role, passwordHash })))
              .map(userView),
          ),
        ),
      ),
    },
    "/api/users/:id": {
      PATCH: auth_.guard("users:write", (req: BunRequest<"/api/users/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(user)
            .andThen((u) =>
              body(req, UserPatch).andThen((p) =>
                keepsAnOwner(u.id, p.role ?? u.role)
                  .andThen(() => hashed(p.password))
                  .andThen((passwordHash) =>
                    lift(
                      updateUser(db, u.id, {
                        ...(p.name !== undefined && { name: p.name }),
                        ...(p.role !== undefined && { role: p.role }),
                        ...(passwordHash !== undefined && { passwordHash }),
                      }),
                    ),
                  ),
              ),
            )
            .map(userView),
        ),
      ),
      DELETE: auth_.guard("users:write", (req: BunRequest<"/api/users/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(user)
            .andThen((u) => keepsAnOwner(u.id).andThen(() => lift(deleteUser(db, u.id))))
            .map((deleted) => ({ deleted })),
        ),
      ),
    },
    // The TV fetches the stream itself, so the caller's media token rides in `path`.
    "/api/cast": {
      GET: auth_.guard("media:read", () => {
        cast.ask();
        return Response.json(cast.state());
      }),
    },
    "/api/cast/:device/load": {
      POST: auth_.guard("media:read", (req: BunRequest<"/api/cast/:device/load">, _srv, caller) =>
        respond(body(req, CastLoad).andThen((o) => cast.load(req.params.device, o, caller.userId))),
      ),
    },
    "/api/cast/:device": {
      POST: auth_.guard("media:read", (req: BunRequest<"/api/cast/:device">) =>
        respond(
          body(req, CastCommand).andThen((c) =>
            c.type === "subtitles" ? cast.subtitles(req.params.device, c) : cast.command(req.params.device, c),
          ),
        ),
      ),
    },
    "/events": auth_.guard(
      "library:read",
      (req: Request, server: Bun.Server<unknown>) => {
        server.timeout(req, 0);
        return sse.handler(req);
      },
      { query: true },
    ),
  };
  gauge("skoop.sse.clients", "Connected /events listeners", () => [{ value: sse.size() }]);
  gauge("skoop.streams.active", "ffmpeg processes serving viewers", () => [{ value: files.active() }]);
  gauge("skoop.cast.sessions", "Cast sessions", () => [{ value: cast.state().sessions.length }]);
  gauge("skoop.downloads", "Downloads by state", () =>
    Object.entries(Object.groupBy(listDownloads(db).unwrapOr([]), (j) => j.state)).map(([downloadState, js]) => ({
      value: js?.length ?? 0,
      attributes: { state: downloadState },
    })),
  );
  return {
    routes: observe({ ...compressed(routes), ...auth_.routes }),
    fallback: observed("*", fallback),
    health,
    web: web !== undefined,
    publish,
    // Printed by the daemon while nobody owns this install yet.
    setupToken: auth_.setupToken,
    close: () => {
      clearInterval(tick);
      cast.close();
      files.close();
      probes.close();
      sse.close();
    },
  };
};

export type Api = ReturnType<typeof api>;
