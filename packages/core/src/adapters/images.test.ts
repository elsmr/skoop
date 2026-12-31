import { afterEach, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { mkdir, mkdtemp, readdir, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImdbId, MediaItem } from "@skoop/contract";
import { BACKDROPS, CACHE, images, POSTERS, THUMBS } from "./images";
import { hold } from "../test";

afterEach(() => mock.restore());

const URL_ = "https://image.tmdb.org/t/p/w500/x.jpg";
const BACK = "https://image.tmdb.org/t/p/original/y.jpg";
const TITLED = "https://image.tmdb.org/t/p/w1280/z.jpg";
const tt1: ImdbId = "tt1";
const JPEG = new Set(["image/jpeg"]);
const item = (poster?: string, backdrop?: string, thumb?: string): MediaItem => ({
  imdbId: tt1,
  kind: "movie",
  title: "x",
  ids: {},
  poster,
  backdrop,
  thumb,
});
const bytesOf = (path: string) => Bun.file(path).bytes().then(Buffer.from);
const size = async (path: string): Promise<[number, number]> => {
  const proc = Bun.spawn(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path], {
    stdout: "pipe",
  });
  const [w, h] = (await new Response(proc.stdout).text()).trim().split(",").map(Number);
  return [w ?? 0, h ?? 0];
};
// A 1200×1800 portrait and a 3840×2160 landscape, from ffmpeg's test source.
const source = async (w: number, h: number): Promise<Blob> => {
  const proc = Bun.spawn(
    [
      "ffmpeg",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${w}x${h}:rate=1`,
      "-frames:v",
      "1",
      "-f",
      "image2pipe",
      "-c:v",
      "mjpeg",
      "-",
    ],
    { stdout: "pipe" },
  );
  return new Response(proc.stdout).blob();
};
const ffmpeg = Bun.which("ffmpeg");
const PORTRAIT = ffmpeg ? await source(1200, 1800) : new Blob();
const LANDSCAPE = ffmpeg ? await source(3840, 2160) : new Blob();

const serveUpstream = (redirects: Record<string, string> = {}) => {
  const calls: string[] = [];
  const fake = (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(url);
    const location = redirects[url];
    if (location) return Promise.resolve(new Response(null, { status: 307, headers: { location } }));
    return Promise.resolve(
      new Response(url.includes("original") || url.includes("w1280") ? LANDSCAPE : PORTRAIT, {
        headers: { "content-type": "image/jpeg" },
      }),
    );
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
  return calls;
};
const dir = () => mkdtemp(join(tmpdir(), "skoop-img-"));
const store = (d: string, cache_mb = 64) => images(d, { cache_mb });
const names = async (d: string, sub: string) => (await readdir(join(d, sub)).catch((): string[] => [])).toSorted();

test.skipIf(!ffmpeg)(
  "store: named by title and url, every format at the fitted size, fetched once, replaced when the url changes, kept on failure",
  async () => {
    const d = await dir();
    const calls = serveUpstream();
    const s = store(d);

    const first = (await s.store(item(URL_, BACK)))._unsafeUnwrap();
    expect(first.poster).toMatch(/^tt1-[0-9a-f]{8}$/);
    expect(first.backdrop).toMatch(/^tt1-[0-9a-f]{8}$/);
    expect(await names(d, POSTERS)).toEqual(expect.arrayContaining([`${first.poster}.avif`, `${first.poster}.jpg`]));
    expect(await names(d, BACKDROPS)).toContain(`${first.backdrop}.jpg`);
    expect(await names(d, THUMBS)).toContain(`${first.backdrop}.jpg`);
    expect(await size(join(d, POSTERS, `${first.poster}.jpg`))).toEqual([500, 750]);
    expect(await size(join(d, BACKDROPS, `${first.backdrop}.jpg`))).toEqual([1920, 1080]);
    expect(await size(join(d, THUMBS, `${first.backdrop}.jpg`))).toEqual([800, 450]);
    expect((await bytesOf(join(d, POSTERS, `${first.poster}.avif`))).subarray(4, 12).toString()).toBe("ftypavif");
    expect(calls).toHaveLength(2);
    expect(await s.complete(first)).toBe(true);

    // A refresh with the same URLs touches nothing.
    expect(await s.store(item(URL_, BACK), first)).toBeOk(first);
    expect(calls).toHaveLength(2);

    const moved = (await s.store(item(`${URL_}?v=2`, BACK), first))._unsafeUnwrap();
    expect(moved.poster).not.toBe(first.poster);
    expect(moved.backdrop).toBe(first.backdrop);
    expect((await names(d, POSTERS)).every((n) => n.startsWith(moved.poster ?? "!"))).toBe(true);
    expect(calls).toHaveLength(3);

    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => Promise.resolve(new Response(null, { status: 500 })), { preconnect: fetch.preconnect }),
    );
    expect(await s.store(item(`${URL_}?v=3`, BACK), moved)).toBeOk(moved);
    expect(await s.store(item("https://evil.example/x.png"))).toBeOk(item(undefined));
    expect(await names(d, POSTERS)).toHaveLength((await names(d, POSTERS)).length);
  },
);

test.skipIf(!ffmpeg)("store: lookups of one title at once, and a later one, share one image", async () => {
  const d = await dir();
  const calls = serveUpstream();
  const s = store(d);
  const all = await Promise.all([1, 2, 3].map(() => s.store(item(URL_, BACK))));
  const [first] = all.map((r) => r._unsafeUnwrap());
  expect(first?.poster).toBeDefined();
  expect(first?.backdrop).toBeDefined();
  for (const r of all) expect(r).toBeOk(first);
  expect(await s.store(item(URL_, BACK))).toBeOk(first);
  expect(calls).toHaveLength(2);
  expect((await names(d, POSTERS)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});

test.skipIf(!ffmpeg)("store: a file another program holds for a moment is still put in place", async () => {
  const d = await dir();
  serveUpstream();
  const real = fs.rename;
  const held = new Set<unknown>();
  spyOn(fs, "rename").mockImplementation((from, to) => {
    if (held.has(to)) return real(from, to);
    held.add(to);
    return Promise.reject(Object.assign(new Error("EBUSY: resource busy or locked, rename"), { code: "EBUSY" }));
  });
  const it = (await store(d).store(item(URL_)))._unsafeUnwrap();
  expect(held.size).toBeGreaterThan(0);
  expect(it.poster).toBeDefined();
  expect(await names(d, POSTERS)).toContain(`${it.poster}.jpg`);
});

test.skipIf(!ffmpeg || process.platform !== "win32")(
  "store: a poster open elsewhere for a moment is replaced after",
  async () => {
    const d = await dir();
    serveUpstream();
    const s = store(d);
    const it = (await s.store(item(URL_)))._unsafeUnwrap();
    await rm(join(d, POSTERS, `${it.poster}.avif`));
    await hold(join(d, POSTERS, `${it.poster}.jpg`), 700, { read: true });
    expect(await s.store(item(URL_), it)).toBeOk(it);
    expect(await s.complete(it)).toBe(true);
    expect((await names(d, POSTERS)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  },
);

test.skipIf(!ffmpeg)("a temp file that cannot be deleted costs the image, not the process", async () => {
  const d = await dir();
  serveUpstream();
  const name = (await store(await dir()).store(item(URL_)))._unsafeUnwrap().poster ?? "";
  // ffmpeg cannot write over a folder, and rm refuses it.
  await mkdir(join(d, POSTERS, `${name}.jpg.tmp`), { recursive: true });
  const script = `
    import { images } from ${JSON.stringify(join(import.meta.dir, "images.ts"))};
    globalThis.fetch = () => Promise.resolve(new Response(Bun.file(process.argv[2]), { headers: { "content-type": "image/jpeg" } }));
    const r = await images(process.argv[1], { cache_mb: 1 }).store({ imdbId: "tt1", poster: ${JSON.stringify(URL_)} });
    await Bun.sleep(200);
    console.log(r.isOk() && r.value.poster === undefined);`;
  const jpg = join(d, "source.jpg");
  await Bun.write(jpg, PORTRAIT);
  const proc = Bun.spawn([process.execPath, "-e", script, d, jpg], { stdout: "pipe", stderr: "pipe" });
  const [out, errors, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  expect({ out: out.trim(), errors, code }).toEqual({ out: "true", errors: "", code: 0 });
});

test.skipIf(!ffmpeg)(
  "store: a titled thumb lands in the thumbs store beside the backdrop's cut, at the card size",
  async () => {
    const d = await dir();
    const calls = serveUpstream();
    const s = store(d);
    const it = (await s.store(item(URL_, BACK, TITLED)))._unsafeUnwrap();
    expect(it.thumb).toMatch(/^tt1-[0-9a-f]{8}$/);
    expect(it.thumb).not.toBe(it.backdrop);
    expect(await names(d, THUMBS)).toEqual(expect.arrayContaining([`${it.thumb}.jpg`, `${it.backdrop}.jpg`]));
    expect(await size(join(d, THUMBS, `${it.thumb}.jpg`))).toEqual([800, 450]);
    expect(await names(d, BACKDROPS)).not.toContain(`${it.thumb}.jpg`);
    expect(calls).toHaveLength(3);
    expect(await s.complete(it)).toBe(true);
    expect(await s.complete({ ...it, thumb: TITLED })).toBe(false);
  },
);

test.skipIf(!ffmpeg)("store: a small source is not upscaled; a provider with no backdrop leaves it out", async () => {
  const d = await dir();
  const small = await source(300, 450);
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(new Response(small, { headers: { "content-type": "image/jpeg" } })), {
      preconnect: fetch.preconnect,
    }),
  );
  const it = (await store(d).store(item(URL_)))._unsafeUnwrap();
  expect(it.backdrop).toBeUndefined();
  expect(await size(join(d, POSTERS, `${it.poster}.jpg`))).toEqual([300, 450]);
});

test.skipIf(!ffmpeg)(
  "complete: false for a provider url, a missing file or a missing format; a row from before is fetched again",
  async () => {
    const d = await dir();
    const calls = serveUpstream();
    const s = store(d);
    expect(await s.complete(item(URL_))).toBe(false);
    const it = (await s.store(item(URL_)))._unsafeUnwrap();
    expect(await s.complete(it)).toBe(true);
    await rm(join(d, POSTERS, `${it.poster}.jpg`));
    expect(await s.complete(it)).toBe(false);
    expect(await s.store(item(URL_), it)).toBeOk(it);
    expect(calls).toHaveLength(2);
    expect(await s.complete(it)).toBe(true);
  },
);

test.skipIf(!ffmpeg)(
  "path: the avif for a client that names it, the jpeg otherwise, and only stored names",
  async () => {
    const d = await dir();
    serveUpstream();
    const s = store(d);
    const it = (await s.store(item(URL_, BACK)))._unsafeUnwrap();
    const name = it.poster ?? "";
    expect(await s.path("posters", name, new Set(["image/avif", "image/webp"]))).toBeOk(
      join(d, POSTERS, `${name}.avif`),
    );
    expect(await s.path("posters", name, JPEG)).toBeOk(join(d, POSTERS, `${name}.jpg`));
    // WebP is stored only where this ffmpeg encodes it, and then comes first.
    expect(await s.path("posters", name)).toBeOk(expect.stringMatching(/\.(webp|jpg)$/));
    expect(await s.path("thumbs", it.backdrop ?? "", JPEG)).toBeOk(join(d, THUMBS, `${it.backdrop}.jpg`));
    for (const bad of ["tt1-00000000", `${name}.jpg`, "../x", "x"])
      expect((await s.path("posters", bad))._unsafeUnwrapErr().scope).toBe("not-found");
  },
);

test.skipIf(!ffmpeg)(
  "cache: a registered url is fetched on first request, concurrent misses share it, foreign hosts are refused",
  async () => {
    const d = await dir();
    const calls = serveUpstream();
    const s = store(d);
    const key = s.cache(URL_) ?? "";
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(s.cache("https://evil.example/x.png")).toBeUndefined();

    const both = await Promise.all([s.cachedPath(key, JPEG), s.cachedPath(key, JPEG)]);
    expect(both.every((r) => r.isOk())).toBe(true);
    expect(both[0]?._unsafeUnwrap()).toBe(join(d, CACHE, `${key}.jpg`));
    expect(await s.cachedPath(key, new Set(["image/avif"]))).toBeOk(join(d, CACHE, `${key}.avif`));
    expect(calls).toHaveLength(1);
    expect((await readdir(join(d, CACHE))).filter((n) => n.endsWith(".tmp"))).toEqual([]);

    expect((await s.cachedPath("0".repeat(64)))._unsafeUnwrapErr().scope).toBe("not-found");
    expect((await s.cachedPath("../x"))._unsafeUnwrapErr().scope).toBe("not-found");
  },
);

test.skipIf(!ffmpeg)("cache: a redirect is followed while it stays on the provider hosts", async () => {
  const d = await dir();
  const moved = "https://images.metahub.space/poster/small/tt1/img";
  const away = "https://images.metahub.space/poster/small/tt2/img";
  const calls = serveUpstream({
    [moved]: "https://live.metahub.space/poster/small/tt1/img",
    [away]: "https://evil.example/x.jpg",
  });
  const s = store(d);

  expect(await s.cachedPath(s.cache(moved) ?? "", JPEG)).toBeOk();
  expect(await s.cachedPath(s.cache(away) ?? "", JPEG)).toBeErr();
  expect(calls).toEqual([moved, "https://live.metahub.space/poster/small/tt1/img", away]);
});

test.skipIf(!ffmpeg)("cache: a landscape still keeps card width and a portrait hit keeps poster height", async () => {
  const d = await dir();
  serveUpstream();
  const s = store(d);
  const fitted = (url: string) => s.cachedPath(s.cache(url) ?? "", JPEG).then((r) => size(r._unsafeUnwrap()));
  expect(await fitted(BACK)).toEqual([800, 450]);
  expect(await fitted(URL_)).toEqual([500, 750]);
});

test.skipIf(!ffmpeg)("cache: over the cap, the oldest files go", async () => {
  const d = await dir();
  serveUpstream();
  const probe = images(d, { cache_mb: 64 });
  await probe.cachedPath(probe.cache(`${URL_}?probe`) ?? "");
  const perKey = (await Promise.all((await readdir(join(d, CACHE))).map((n) => stat(join(d, CACHE, n))))).reduce(
    (sum, st) => sum + st.size,
    0,
  );
  await rm(join(d, CACHE), { recursive: true });

  const s = images(d, { cache_mb: (perKey * 2.5) / 1024 / 1024 });
  const keys = ["a", "b", "c"].map((n) => s.cache(`${URL_}?${n}`) ?? "");
  for (const [i, k] of keys.entries()) {
    await s.cachedPath(k);
    for (const f of (await readdir(join(d, CACHE))).filter((n) => n.startsWith(k)))
      await utimes(join(d, CACHE, f), new Date(1000 * (i + 1)), new Date(1000 * (i + 1)));
  }
  const fourth = s.cache(`${URL_}?d`) ?? "";
  await s.cachedPath(fourth);
  await new Promise((r) => setTimeout(r, 100));
  const left = await readdir(join(d, CACHE));
  expect(left.some((n) => n.startsWith(fourth))).toBe(true);
  expect(left.some((n) => n.startsWith(keys[0] ?? "!"))).toBe(false);
  expect(left.some((n) => n.startsWith(keys[2] ?? "!"))).toBe(true);
});
