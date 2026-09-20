import { createHash } from "node:crypto";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { attemptAsync, errAsync, fail, type Failure, okAsync, type RA } from "../result";
import type { MediaItem } from "../types";
import { upstream as fakeable } from "./http";

const SCOPE = "images";

// Where the metadata providers host posters and stills; nothing else is fetched.
const HOSTS = ["tmdb.org", "metahub.space", "media-amazon.com", "tvmaze.com"];
const allowed = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`));
};

// Two stores under one directory. A title's poster is fetched when its
// metadata is, named by the title so it can be found without the provider
// URL, and kept for as long as the title is. Everything else the UI shows
// (search hits, episode stills) is fetched on first request into a bounded
// cache that drops its oldest files.
export const POSTERS = "posters";
export const CACHE = "cache";
const POSTER_NAME = /^tt\d+-[0-9a-f]{8}\.(avif|webp|jpg|png)$/;
const HASH = /^[0-9a-f]{64}$/;

const EXT: Record<string, string> = {
  "image/avif": "avif",
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

const ENCODERS: [string, string[]][] = [
  ["libaom-av1", ["-c:v", "libaom-av1", "-still-picture", "1", "-cpu-used", "6", "-crf", "30"]],
  ["libsvtav1", ["-c:v", "libsvtav1", "-preset", "8", "-crf", "35"]],
];
// Poster heights are odd as often as not; libsvtav1 refuses odd 4:2:0 dimensions.
const encoderArgs = (codec: string[], out: string) => [
  ..."-hide_banner -loglevel error -y -i pipe:0 -frames:v 1".split(" "),
  ..."-vf scale=ceil(iw/2)*2:ceil(ih/2)*2 -pix_fmt yuv420p".split(" "),
  ...codec,
  "-f",
  "avif",
  out,
];

const detectEncoder = async (ffmpeg: string): Promise<string[] | undefined> => {
  const proc = Bun.spawn([ffmpeg, "-hide_banner", "-encoders"], { stdout: "pipe", stderr: "ignore" });
  const listed = await new Response(proc.stdout).text();
  return ENCODERS.find(([name]) => listed.includes(` ${name} `))?.[1];
};

export type ImagesConfig = { cache_mb: number };

export type Images = {
  // The item with `posterFile` naming its poster under posters/. Fetched and
  // encoded when the provider URL is new to this title; a failure is logged
  // and leaves the item as it was.
  poster(item: MediaItem): RA<MediaItem>;
  // Where a poster file is on disk; not-found for a name that is not one.
  posterPath(name: string): RA<string>;
  // Registers a URL for lazy fetching and starts it; the cache key, or
  // undefined for a host that is not proxied.
  cache(url: string): string | undefined;
  // Where the cache file for a key is on disk, once fetched.
  cachedPath(key: string): RA<string>;
};

// `ffmpeg: null` means store what the provider sends, unencoded.
export const images = (
  dir: string,
  config: ImagesConfig,
  log: (f: Failure) => void,
  ffmpeg = Bun.which("ffmpeg"),
): Images => {
  const encoder: Promise<string[] | undefined> = ffmpeg ? detectEncoder(ffmpeg) : Promise.resolve(undefined);
  const hash = (url: string) => createHash("sha256").update(url).digest("hex");
  const missing = (what: string) => fail("not-found", what);

  const exists = (path: string) => Bun.file(path).exists();
  const onDisk = async (stem: string): Promise<string | undefined> => {
    for (const ext of Object.values(EXT)) if (await exists(`${stem}.${ext}`)) return `${stem}.${ext}`;
    return undefined;
  };

  const upstream = (url: string): RA<{ bytes: Uint8Array; ext: string }> =>
    attemptAsync(
      SCOPE,
      fetch(fakeable(url), {
        headers: { Accept: "image/webp,image/*" },
        signal: AbortSignal.timeout(20_000),
        // A redirect could leave the allow-listed hosts.
        redirect: "error",
      }),
    ).andThen((res) => {
      const ext = EXT[res.headers.get("content-type")?.split(";")[0]?.trim() ?? ""];
      return res.ok && ext
        ? attemptAsync(SCOPE, res.bytes()).map((bytes) => ({ bytes, ext }))
        : errAsync(fail(SCOPE, `${url}: HTTP ${res.status} ${res.headers.get("content-type") ?? "no content-type"}`));
    });

  const encode = (bin: string, codec: string[], bytes: Uint8Array, out: string): RA<void> =>
    attemptAsync(
      SCOPE,
      (async () => {
        const proc = Bun.spawn([bin, ...encoderArgs(codec, out)], { stdin: "pipe", stdout: "ignore", stderr: "pipe" });
        proc.stdin.write(bytes);
        await proc.stdin.end();
        return Promise.all([new Response(proc.stderr).text(), proc.exited]);
      })(),
    ).andThen(([errText, code]) =>
      code === 0 ? okAsync(undefined) : errAsync(fail(SCOPE, `ffmpeg exit ${code}: ${errText.trim()}`)),
    );

  // Fetches `url` to `<stem>.<ext>`, written under a temp name and renamed so
  // a half-written file is never served. The final path.
  const store = (url: string, stem: string): RA<string> =>
    attemptAsync(SCOPE, Promise.all([mkdir(join(stem, ".."), { recursive: true }), encoder]))
      .andThen(([, codec]) => upstream(url).map(({ bytes, ext }) => ({ bytes, ext, codec })))
      .andThen(({ bytes, ext, codec }) => {
        const final = `${stem}.${ffmpeg && codec ? "avif" : ext}`;
        const tmp = `${final}.${process.pid}.tmp`;
        const write: RA<unknown> =
          ffmpeg && codec ? encode(ffmpeg, codec, bytes, tmp) : attemptAsync(SCOPE, Bun.write(tmp, bytes));
        return write
          .andThen(() => attemptAsync(SCOPE, rename(tmp, final)))
          .map(() => final)
          .orTee(() => void rm(tmp, { force: true }));
      });

  // ---- posters ---------------------------------------------------------------

  const posterDir = join(dir, POSTERS);
  const poster = (item: MediaItem): RA<MediaItem> => {
    if (!item.poster || !allowed(item.poster)) return okAsync(item);
    const stem = `${item.imdbId}-${hash(item.poster).slice(0, 8)}`;
    const current = item.posterFile?.startsWith(`${stem}.`) ? exists(join(posterDir, item.posterFile)) : false;
    return attemptAsync(SCOPE, Promise.resolve(current))
      .andThen((have) =>
        have
          ? okAsync(item)
          : store(item.poster ?? "", join(posterDir, stem))
              .andThen((path) => {
                const old = item.posterFile ? rm(join(posterDir, item.posterFile), { force: true }) : Promise.resolve();
                return attemptAsync(
                  SCOPE,
                  old.catch(() => undefined),
                ).map(() => path);
              })
              .map((path) => ({ ...item, posterFile: path.slice(posterDir.length + 1) })),
      )
      .orElse((f) => {
        log(f);
        return okAsync(item);
      });
  };
  const posterPath = (name: string): RA<string> => {
    if (!POSTER_NAME.test(name)) return errAsync(missing(`not a poster: ${name}`));
    const path = join(posterDir, name);
    return attemptAsync(SCOPE, exists(path)).andThen((ok) =>
      ok ? okAsync(path) : errAsync(missing(`no poster ${name}`)),
    );
  };

  // ---- cache -----------------------------------------------------------------

  const cacheDir = join(dir, CACHE);
  const known = new Map<string, string>();
  // Concurrent misses on one key share a single fetch+encode.
  const inflight = new Map<string, RA<string>>();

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
    await Promise.all(doomed.names.map((n) => rm(join(cacheDir, n), { force: true })));
  };

  const cachedPath = (key: string): RA<string> => {
    if (!HASH.test(key)) return errAsync(missing(`not a cache key: ${key}`));
    const stem = join(cacheDir, key);
    return attemptAsync(SCOPE, onDisk(stem)).andThen((hit) => {
      if (hit) return okAsync(hit);
      const url = known.get(key);
      if (!url) return errAsync(missing(`unknown image ${key}`));
      const pending =
        inflight.get(key) ??
        store(url, stem)
          .andTee(() => void evict())
          .andTee(() => inflight.delete(key))
          .orTee(() => inflight.delete(key));
      inflight.set(key, pending);
      return pending;
    });
  };
  const queue = { tail: Promise.resolve() };
  const cache = (url: string): string | undefined => {
    if (!allowed(url)) return undefined;
    const key = hash(url);
    if (!known.has(key)) {
      known.set(key, url);
      queue.tail = queue.tail.then(() => cachedPath(key).match(() => undefined, log));
    }
    return key;
  };

  return { poster, posterPath, cache, cachedPath };
};
