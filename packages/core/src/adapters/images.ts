import { createHash } from "node:crypto";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../log";
import type { MediaItem } from "@skoop/contract";
import { inSpan, SpanKind } from "../telemetry";
import { upstream as fakeable } from "./http";
import { backoff } from "@skoop/std/backoff";
import { attemptAsync, errAsync, fail, failure, fromSafe, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "images";

// Where the metadata providers host posters and stills; nothing else is fetched.
const HOSTS = ["tmdb.org", "metahub.space", "media-amazon.com", "tvmaze.com"];
const allowed = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`));
};

// Two stores under one directory. A title's poster, backdrop and thumb are
// fetched when its metadata is, named by the title so they can be found
// without the provider URL, and kept for as long as the title is; the
// backdrop is also written small, the landscape card's fallback when the
// providers had no titled thumb. Everything else the UI shows (search
// hits, episode stills) is fetched on first request into a bounded cache that
// drops its oldest files.
//
// Every image is encoded here in each format a client might name in Accept:
// AVIF first, WebP when the encoder is built in, and JPEG for the rest —
// Android TV decodes AVIF through a MediaCodec session per image, hundreds of
// milliseconds each, and asks for JPEG instead. A stored name is the stem;
// the route picks the file.
export const POSTERS = "posters";
export const BACKDROPS = "backdrops";
export const THUMBS = "thumbs";
export const CACHE = "cache";
export type Store = typeof POSTERS | typeof BACKDROPS | typeof THUMBS;
const NAME = /^tt\d+-[0-9a-f]{8}$/;
const HASH = /^[0-9a-f]{64}$/;

// Longest edge each store fits inside; a smaller source is never upscaled.
// The cache holds portrait search hits and 16:9 episode stills alike, so its box fits both.
const FIT: Record<Store | typeof CACHE, [number, number]> = {
  posters: [500, 750],
  backdrops: [1920, 1080],
  thumbs: [800, 450],
  cache: [800, 750],
};

const TYPES: Record<string, string> = { "image/avif": "avif", "image/webp": "webp", "image/jpeg": "jpg" };
// What is served when the client named nothing we have: the originals before the AVIF.
const FALLBACK = ["webp", "jpg", "avif"];

const AVIF_ENCODERS: [string, string[]][] = [
  ["libaom-av1", ["-c:v", "libaom-av1", "-still-picture", "1", "-cpu-used", "6", "-crf", "26"]],
  ["libsvtav1", ["-c:v", "libsvtav1", "-preset", "8", "-crf", "30"]],
];
type Codecs = { avif?: string[]; webp: boolean };
const detectCodecs = async (ffmpeg: string): Promise<Codecs> => {
  const proc = Bun.spawn([ffmpeg, "-hide_banner", "-encoders"], { stdout: "pipe", stderr: "ignore" });
  const listed = await new Response(proc.stdout).text();
  return {
    avif: AVIF_ENCODERS.find(([name]) => listed.includes(` ${name} `))?.[1],
    webp: listed.includes(" libwebp "),
  };
};
const produced = (c: Codecs): string[] => ["jpg", ...(c.webp ? ["webp"] : []), ...(c.avif ? ["avif"] : [])];

// One ffmpeg run decodes the source once and writes every format at one
// size. Even dimensions because libsvtav1 refuses odd 4:2:0 frames.
const outputs = (c: Codecs, [w, h]: [number, number], stem: string): string[] => {
  const fit = [
    "-vf",
    `scale=w='min(${w},iw)':h='min(${h},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
  ];
  const frame = ["-frames:v", "1", ...fit];
  return [
    ...frame,
    "-pix_fmt",
    "yuvj420p",
    "-c:v",
    "mjpeg",
    "-q:v",
    "3",
    "-f",
    "image2",
    `${stem}.jpg.tmp`,
    ...(c.webp ? [...frame, "-c:v", "libwebp", "-quality", "82", "-f", "webp", `${stem}.webp.tmp`] : []),
    ...(c.avif ? [...frame, "-pix_fmt", "yuv420p", ...c.avif, "-f", "avif", `${stem}.avif.tmp`] : []),
  ];
};

// On Windows a file someone else has open cannot be renamed, and a virus scanner opens every new one.
const BUSY = new Set<unknown>(["EBUSY", "EPERM", "EACCES"]);
const RETRIES = 5;
const place = (from: string, to: string, tried = 0): Promise<void> =>
  rename(from, to).catch(async (e: unknown) => {
    if (tried === RETRIES || !(e instanceof Error && "code" in e && BUSY.has(e.code))) return Promise.reject(e);
    await Bun.sleep(backoff(tried, { baseMs: 50, maxMs: 1_000 }));
    return place(from, to, tried + 1);
  });

export type ImagesConfig = { cache_mb: number };

export type Images = {
  // The item with its provider `poster`, `backdrop` and `thumb` URLs replaced
  // by the names of the files stored here. `prev` is the row already saved: its
  // files are kept when the provider still points at the same image, and
  // replaced otherwise. A failure is logged and leaves prev's name in place.
  store(item: MediaItem, prev?: MediaItem): RA<MediaItem>;
  // Whether the item's images are stored: a name for each URL the providers
  // gave, and its files on disk in every format this host encodes. False
  // asks for a provider round-trip, which stores what is missing.
  complete(item: MediaItem): Promise<boolean>;
  // Where a stored image is on disk, in the format best for a client that
  // accepts `types` (MIME types named in Accept); not-found for a name that is not one.
  path(store: Store, name: string, types?: ReadonlySet<string>): RA<string>;
  // Registers a URL for lazy fetching and starts it; the cache key, or
  // undefined for a host that is not proxied.
  cache(url: string): string | undefined;
  // Where the cache file for a key is on disk, once fetched, as for path.
  cachedPath(key: string, types?: ReadonlySet<string>): RA<string>;
};

export const images = (dir: string, config: ImagesConfig, ffmpeg = Bun.which("ffmpeg")): Images => {
  const codecs: Promise<Codecs> = (ffmpeg ? detectCodecs(ffmpeg) : Promise.resolve({ webp: false })).catch(
    (e: unknown) => (log.failure(failure(SCOPE)(e)), { webp: false }),
  );
  const hash = (url: string) => createHash("sha256").update(url).digest("hex");
  const missing = (what: string) => fail("not-found", what);
  const exists = (path: string) => Bun.file(path).exists();

  // The file to serve: what the client named, in our order of preference,
  // then the fallbacks — an image stored before every format was kept may
  // have only some.
  const variant = async (stem: string, types: ReadonlySet<string>): Promise<string | undefined> => {
    const named = Object.entries(TYPES).flatMap(([type, ext]) => (types.has(type) ? [ext] : []));
    for (const ext of [...named, ...FALLBACK]) if (await exists(`${stem}.${ext}`)) return `${stem}.${ext}`;
    return undefined;
  };
  const whole = async (stem: string): Promise<boolean> => {
    const have = await Promise.all(produced(await codecs).map((ext) => exists(`${stem}.${ext}`)));
    return have.every(Boolean);
  };
  const remove = (stem: string): Promise<void> =>
    Promise.all(Object.values(TYPES).map((ext) => rm(`${stem}.${ext}`, { force: true }))).then(() => undefined);

  // Not adapters/http.ts (no retries, no redirects), so its own client span.
  // Redirects are followed by hand: each hop must stay on the allowed hosts
  // (metahub sends posters on to live.metahub.space).
  const upstream = (url: string, hops = 5): RA<Uint8Array> => {
    const host = URL.canParse(url) ? new URL(url).host : "?";
    const attributes = { "http.request.method": "GET", "server.address": host, "skoop.provider": SCOPE };
    return inSpan(`GET ${host}`, { kind: SpanKind.CLIENT, attributes }, (span) =>
      attemptAsync(
        SCOPE,
        fetch(fakeable(url), {
          headers: { Accept: "image/*" },
          signal: AbortSignal.timeout(20_000),
          redirect: "manual",
        }),
      ).andThen((res) => {
        span.setAttribute("http.response.status_code", res.status);
        const location = res.headers.get("location");
        if (res.status >= 300 && res.status < 400 && location) {
          const next = URL.canParse(location, url) ? new URL(location, url).href : location;
          if (!allowed(next)) return errAsync(fail(SCOPE, `${url}: redirected off the provider hosts to ${next}`));
          if (hops === 0) return errAsync(fail(SCOPE, `${url}: too many redirects`));
          return upstream(next, hops - 1);
        }
        return res.ok && res.headers.get("content-type")?.startsWith("image/")
          ? attemptAsync(SCOPE, res.bytes())
          : errAsync(
              fail(
                res.status === 404 ? "not-found" : SCOPE,
                `${url}: HTTP ${res.status} ${res.headers.get("content-type") ?? "no content-type"}`,
              ),
            );
      }),
    );
  };

  // Encodes `bytes` to every format at each of `sizes`, one stem per size.
  // Written under temp names and renamed together, so a half-written file is
  // never served and a failed run leaves nothing behind.
  const encode = (bytes: Uint8Array, sizes: [keyof typeof FIT, string][]): RA<void> => {
    if (!ffmpeg) return errAsync(fail(SCOPE, "ffmpeg is needed to store images"));
    const bin = ffmpeg;
    return attemptAsync(SCOPE, codecs)
      .andThen((c) => {
        const args = sizes.flatMap(([kind, stem]) => outputs(c, FIT[kind], stem));
        const files = sizes.flatMap(([, stem]) => produced(c).map((ext) => `${stem}.${ext}`));
        const attributes = {
          "process.executable.name": "ffmpeg",
          "skoop.scope": SCOPE,
          "skoop.images.files": files.length,
        };
        return inSpan("ffmpeg", { attributes }, () =>
          attemptAsync(
            SCOPE,
            (async () => {
              const proc = Bun.spawn([bin, "-hide_banner", "-loglevel", "error", "-y", "-i", "pipe:0", ...args], {
                stdin: "pipe",
                stdout: "ignore",
                stderr: "pipe",
              });
              await proc.stdin.write(bytes);
              await proc.stdin.end();
              return Promise.all([new Response(proc.stderr).text(), proc.exited]);
            })(),
          ).andThen(([errText, code]) =>
            code === 0 ? okAsync(undefined) : errAsync(fail(SCOPE, `ffmpeg exit ${code}: ${errText.trim()}`)),
          ),
        )
          .andThen(() => attemptAsync(SCOPE, Promise.all(files.map((f) => place(`${f}.tmp`, f)))))
          .orElse((f) =>
            fromSafe(Promise.allSettled(files.map((file) => rm(`${file}.tmp`, { force: true })))).andThen(() =>
              errAsync(f),
            ),
          );
      })
      .andThen(() => okAsync(undefined));
  };

  // ---- posters and backdrops -------------------------------------------------

  const stores: Record<Store, string> = {
    posters: join(dir, POSTERS),
    backdrops: join(dir, BACKDROPS),
    thumbs: join(dir, THUMBS),
  };
  // A backdrop is written full size and as a thumb; both share the name.
  const sized = (kind: Store, stem: string): [Store, string][] =>
    kind === "backdrops"
      ? [
          ["backdrops", join(stores.backdrops, stem)],
          ["thumbs", join(stores.thumbs, stem)],
        ]
      : [[kind, join(stores[kind], stem)]];
  const isStored = (name: string) => NAME.test(name);

  // Several lookups of one title at once share a single fetch+encode: two would
  // write the same temp files.
  const making = new Map<string, RA<void>>();
  const make = (kind: Store, stem: string, url: string): RA<void> => {
    const key = `${kind}/${stem}`;
    const pending =
      making.get(key) ??
      attemptAsync(SCOPE, whole(join(stores[kind], stem)))
        .andThen((current) =>
          current
            ? okAsync(undefined)
            : attemptAsync(SCOPE, Promise.all(Object.values(stores).map((d) => mkdir(d, { recursive: true }))))
                .andThen(() => upstream(url))
                .andThen((bytes) => encode(bytes, sized(kind, stem))),
        )
        .andTee(() => making.delete(key))
        .orTee(() => making.delete(key));
    making.set(key, pending);
    return pending;
  };

  // One image of an item: the stored name to record. A value that is already
  // a stored name (a row saved by this daemon) or an unusable URL keeps what
  // prev had; a URL whose files are all there is current.
  const one = (
    kind: Store,
    imdbId: string,
    url: string | undefined,
    prev: string | undefined,
  ): RA<string | undefined> => {
    if (url === undefined || isStored(url) || !allowed(url)) return okAsync(prev);
    const stem = `${imdbId}-${hash(url).slice(0, 8)}`;
    return make(kind, stem, url)
      .andThen(() =>
        attemptAsync(
          SCOPE,
          prev && prev !== stem
            ? Promise.all(sized(kind, prev).map(([, p]) => remove(p))).catch(() => undefined)
            : Promise.resolve(undefined),
        ),
      )
      .map(() => stem)
      .orElse((f) => {
        log.failure(f);
        return okAsync(prev);
      });
  };

  const store = (item: MediaItem, prev?: MediaItem): RA<MediaItem> =>
    one("posters", item.imdbId, item.poster, prev?.poster).andThen((poster) =>
      one("backdrops", item.imdbId, item.backdrop, prev?.backdrop).andThen((backdrop) =>
        one("thumbs", item.imdbId, item.thumb, prev?.thumb).map((thumb) => ({ ...item, poster, backdrop, thumb })),
      ),
    );

  const complete = async (item: MediaItem): Promise<boolean> => {
    const named: [Store, string | undefined][] = [
      ["posters", item.poster],
      ["backdrops", item.backdrop],
      ["thumbs", item.thumb],
    ];
    if (named.some(([, name]) => name !== undefined && !isStored(name))) return false;
    const checks = named.flatMap(([s, name]) => (name ? sized(s, name).map(([, p]) => whole(p)) : []));
    return (await Promise.all(checks)).every(Boolean);
  };

  const path = (kind: Store, name: string, types: ReadonlySet<string> = new Set()): RA<string> => {
    if (!isStored(name)) return errAsync(missing(`not a stored image: ${name}`));
    return attemptAsync(SCOPE, variant(join(stores[kind], name), types)).andThen((p) =>
      p ? okAsync(p) : errAsync(missing(`no ${kind} ${name}`)),
    );
  };

  // ---- cache -----------------------------------------------------------------

  const cacheDir = join(dir, CACHE);
  const known = new Map<string, string>();
  // Concurrent misses on one key share a single fetch+encode.
  const inflight = new Map<string, RA<void>>();

  // Oldest files go first until the cache fits; best-effort, after each write.
  const evict = async (): Promise<void> => {
    const names = await readdir(cacheDir).catch((): string[] => []);
    const files = (
      await Promise.all(
        names.map((n) =>
          stat(join(cacheDir, n)).then(
            (s) => ({ n, s }),
            () => undefined,
          ),
        ),
      )
    )
      .flatMap((f) => (f && f.s.isFile() ? [f] : []))
      .toSorted((a, b) => a.s.mtimeMs - b.s.mtimeMs);
    const cap = config.cache_mb * 1024 * 1024;
    const total = files.reduce((sum, f) => sum + f.s.size, 0);
    const doomed = files.reduce<{ freed: number; names: string[] }>(
      (acc, f) => (total - acc.freed > cap ? { freed: acc.freed + f.s.size, names: [...acc.names, f.n] } : acc),
      { freed: 0, names: [] },
    );
    await Promise.allSettled(doomed.names.map((n) => rm(join(cacheDir, n), { force: true })));
  };

  const cachedPath = (key: string, types: ReadonlySet<string> = new Set()): RA<string> => {
    if (!HASH.test(key)) return errAsync(missing(`not a cache key: ${key}`));
    const stem = join(cacheDir, key);
    const pick = () =>
      attemptAsync(SCOPE, variant(stem, types)).andThen((hit) =>
        hit ? okAsync(hit) : errAsync(missing(`unknown image ${key}`)),
      );
    return pick().orElse((miss) => {
      const url = known.get(key);
      if (!url) return errAsync(miss);
      const pending =
        inflight.get(key) ??
        attemptAsync(SCOPE, mkdir(cacheDir, { recursive: true }))
          .andThen(() => upstream(url))
          .andThen((bytes) => encode(bytes, [[CACHE, stem]]))
          .andTee(() => void evict())
          .andTee(() => inflight.delete(key))
          .orTee(() => inflight.delete(key));
      inflight.set(key, pending);
      return pending.andThen(pick);
    });
  };
  const queue = { tail: Promise.resolve() };
  const cache = (url: string): string | undefined => {
    if (!allowed(url)) return undefined;
    const key = hash(url);
    if (!known.has(key)) {
      known.set(key, url);
      queue.tail = queue.tail.then(() => cachedPath(key).match(() => undefined, log.failure));
    }
    return key;
  };

  return { store, complete, path, cache, cachedPath };
};
