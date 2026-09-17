import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { attemptAsync, errAsync, fail, type Failure, okAsync, type RA } from "@skoop/core";

const SCOPE = "images";

// Where the metadata providers host posters and stills; nothing else is proxied.
const HOSTS = ["tmdb.org", "metahub.space", "media-amazon.com", "tvmaze.com"];
const allowed = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`));
};

export const ROUTE = "/api/images";

// The route is public so <img> URLs stay stable (and cached) across token
// rotation; instead each URL carries an HMAC only the daemon can produce, so
// a peer can only ask for images the daemon has already handed out.
const signer = (secret: string) => (url: string) =>
  createHmac("sha256", secret).update(`images:${url}`).digest("base64url").slice(0, 22);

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

export type Images = {
  // The proxied image, from disk or fetched (and encoded) on first sight;
  // `sig` must be the one `localize` put on the URL.
  get(url: string, sig: string): RA<Response>;
  // Fetch ahead of the browser, one at a time; failures are logged, not raised.
  warm(url: string): void;
  // Rewrites every `poster` / `still` a payload carries to the proxy, so the
  // browser only ever talks to this origin. Pure; runs on SSE payloads too.
  localize(value: unknown): unknown;
};

// `ffmpeg: null` means store what the provider sends, unencoded.
export const images = (
  dir: string,
  secret: string,
  log: (f: Failure) => void,
  ffmpeg = Bun.which("ffmpeg"),
): Images => {
  const sign = signer(secret);
  const signed = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const localize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(localize);
    if (value === null || typeof value !== "object") return value;
    // Only plain objects are walked; Temporal values and the like serialise
    // themselves and have no own enumerable keys to rebuild from.
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([k, x]) =>
        (k === "poster" || k === "still") && typeof x === "string" && allowed(x)
          ? [k, `${ROUTE}?u=${encodeURIComponent(x)}&s=${sign(x)}`]
          : [k, localize(x)],
      ),
    );
  };
  const encoder: Promise<string[] | undefined> = ffmpeg ? detectEncoder(ffmpeg) : Promise.resolve(undefined);
  const key = (url: string) => createHash("sha256").update(url).digest("hex");
  const path = (k: string, ext: string) => join(dir, `${k}.${ext}`);
  const serve = (file: string) =>
    new Response(Bun.file(file), { headers: { "Cache-Control": "public, max-age=31536000, immutable" } });

  const onDisk = async (k: string): Promise<string | undefined> => {
    for (const ext of Object.values(EXT)) if (await Bun.file(path(k, ext)).exists()) return path(k, ext);
    return undefined;
  };

  const upstream = (url: string): RA<{ bytes: Uint8Array; ext: string }> =>
    attemptAsync(
      SCOPE,
      fetch(url, {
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

  // Written under a temp name and renamed, so a half-written file is never served.
  const store = (k: string, url: string): RA<string> =>
    attemptAsync(SCOPE, Promise.all([mkdir(dir, { recursive: true }), encoder]))
      .andThen(([, codec]) => upstream(url).map(({ bytes, ext }) => ({ bytes, ext, codec })))
      .andThen(({ bytes, ext, codec }) => {
        const final = path(k, ffmpeg && codec ? "avif" : ext);
        const tmp = `${final}.${process.pid}.tmp`;
        const write: RA<unknown> =
          ffmpeg && codec ? encode(ffmpeg, codec, bytes, tmp) : attemptAsync(SCOPE, Bun.write(tmp, bytes));
        return write
          .andThen(() => attemptAsync(SCOPE, rename(tmp, final)))
          .map(() => final)
          .orTee(() => void rm(tmp, { force: true }));
      });

  // Concurrent misses on one url share a single fetch+encode.
  const inflight = new Map<string, RA<string>>();
  const locate = (url: string): RA<string> => {
    if (!allowed(url)) return errAsync(fail("api", `not an image host: ${url}`));
    const k = key(url);
    return attemptAsync(SCOPE, onDisk(k)).andThen((hit) => {
      if (hit) return okAsync(hit);
      const pending =
        inflight.get(k) ??
        store(k, url)
          .andTee(() => inflight.delete(k))
          .orTee(() => inflight.delete(k));
      inflight.set(k, pending);
      return pending;
    });
  };

  const queue = { tail: Promise.resolve() };
  return {
    get: (url, sig) => (signed(sig, sign(url)) ? locate(url).map(serve) : errAsync(fail("not-found", "no such image"))),
    localize,
    warm: (url) => {
      queue.tail = queue.tail.then(() => locate(url).match(() => undefined, log));
    },
  };
};
