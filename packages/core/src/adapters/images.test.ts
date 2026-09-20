import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { mkdtemp, readdir, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImdbId, MediaItem } from "../types";
import { CACHE, images, POSTERS } from "./images";
import "../test";

afterEach(() => mock.restore());

const URL_ = "https://image.tmdb.org/t/p/w342/x.jpg";
const tt1: ImdbId = "tt1";
const item = (poster?: string, posterFile?: string): MediaItem => ({
  imdbId: tt1,
  kind: "movie",
  title: "x",
  ids: {},
  poster,
  posterFile,
});
const bytesOf = (path: string) => Bun.file(path).bytes().then(Buffer.from);
// 4×4 PNG: SVT-AV1 refuses anything smaller.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR42mP8y4AALAxEcQA0BwELkIUW/AAAAABJRU5ErkJggg==",
  "base64",
);

const serveUpstream = () => {
  const calls: string[] = [];
  const fake = (input: RequestInfo | URL) => {
    calls.push(String(input));
    return Promise.resolve(new Response(PNG, { headers: { "content-type": "image/png" } }));
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
  return calls;
};
const dir = () => mkdtemp(join(tmpdir(), "skoop-img-"));
const store = (d: string, cache_mb = 64) => images(d, { cache_mb }, () => {}, null);

test("poster: named by title and url, fetched once, replaced when the url changes, kept on failure", async () => {
  const d = await dir();
  const calls = serveUpstream();
  const s = store(d);

  const first = (await s.poster(item(URL_)))._unsafeUnwrap();
  expect(first.posterFile).toMatch(/^tt1-[0-9a-f]{8}\.png$/);
  expect((await bytesOf(join(d, POSTERS, first.posterFile ?? ""))).equals(PNG)).toBe(true);
  expect(await s.poster(first)).toBeOk(first);
  expect(calls).toHaveLength(1);

  const moved = (await s.poster({ ...first, poster: `${URL_}?v=2` }))._unsafeUnwrap();
  expect(moved.posterFile).not.toBe(first.posterFile);
  expect(await readdir(join(d, POSTERS))).toEqual([moved.posterFile ?? ""]);

  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(new Response(null, { status: 500 })), { preconnect: fetch.preconnect }),
  );
  expect(await s.poster({ ...moved, poster: `${URL_}?v=3` })).toBeOk(
    expect.objectContaining({ posterFile: moved.posterFile }),
  );
  expect(await s.poster(item("https://evil.example/x.png"))).toBeOk(item("https://evil.example/x.png"));
  expect(await readdir(d)).toEqual([POSTERS]);
});

test("posterPath: a stored name only", async () => {
  const d = await dir();
  serveUpstream();
  const s = store(d);
  const it = (await s.poster(item(URL_)))._unsafeUnwrap();
  expect(await s.posterPath(it.posterFile ?? "")).toBeOk(join(d, POSTERS, it.posterFile ?? ""));
  for (const bad of ["tt1-00000000.png", "../x.png", `${it.posterFile}.tmp`, "x"])
    expect((await s.posterPath(bad))._unsafeUnwrapErr().scope).toBe("not-found");
});

test("cache: a registered url is fetched on first request, concurrent misses share it, foreign hosts are refused", async () => {
  const d = await dir();
  const calls = serveUpstream();
  const s = store(d);
  const key = s.cache(URL_) ?? "";
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  expect(s.cache("https://evil.example/x.png")).toBeUndefined();

  const both = await Promise.all([s.cachedPath(key), s.cachedPath(key)]);
  expect(both.every((r) => r.isOk())).toBe(true);
  expect(both[0]?._unsafeUnwrap()).toBe(join(d, CACHE, `${key}.png`));
  expect(calls).toHaveLength(1);
  expect((await s.cachedPath(key)).isOk()).toBe(true);
  expect(calls).toHaveLength(1);
  expect((await readdir(join(d, CACHE))).filter((n) => n.endsWith(".tmp"))).toEqual([]);

  expect((await s.cachedPath("0".repeat(64)))._unsafeUnwrapErr().scope).toBe("not-found");
  expect((await s.cachedPath("../x"))._unsafeUnwrapErr().scope).toBe("not-found");
});

test("cache: over the cap, the oldest files go", async () => {
  const d = await dir();
  serveUpstream();
  // PNG is 100 bytes; a cap of 1 MB is scaled down by hand via mtimes and a tiny cap.
  const s = images(d, { cache_mb: 250 / 1024 / 1024 }, () => {}, null);
  const keys = ["a", "b", "c"].map((n) => s.cache(`${URL_}?${n}`) ?? "");
  for (const [i, k] of keys.entries()) {
    await s.cachedPath(k);
    await utimes(join(d, CACHE, `${k}.png`), new Date(1000 * (i + 1)), new Date(1000 * (i + 1)));
  }
  const fourth = s.cache(`${URL_}?d`) ?? "";
  await s.cachedPath(fourth);
  await new Promise((r) => setTimeout(r, 50));
  const left = (await readdir(join(d, CACHE))).toSorted();
  expect(left).toHaveLength(2);
  expect(left).toContain(`${fourth}.png`);
  expect(left).not.toContain(`${keys[0]}.png`);
});

test.if(Bun.which("ffmpeg") !== null)("with ffmpeg: stored as avif", async () => {
  const d = await dir();
  serveUpstream();
  const it = (await images(d, { cache_mb: 64 }, () => {}).poster(item(URL_)))._unsafeUnwrap();
  expect(it.posterFile?.endsWith(".avif")).toBe(true);
  expect((await bytesOf(join(d, POSTERS, it.posterFile ?? ""))).subarray(4, 12).toString()).toBe("ftypavif");
});
