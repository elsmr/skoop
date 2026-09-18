import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { images } from "./images";

afterEach(() => mock.restore());

const URL_ = "https://image.tmdb.org/t/p/w342/x.jpg";
// The proxy URL `localize` hands out, and its `u` for `get`.
const proxied = (store: ReturnType<typeof images>, url: string) => {
  const out: unknown = store.localize({ poster: url });
  const href =
    typeof out === "object" && out !== null && "poster" in out && typeof out.poster === "string" ? out.poster : "";
  return { href, u: new URL(href, "http://x").searchParams.get("u") ?? "" };
};
const get = (store: ReturnType<typeof images>, url: string) => store.get(proxied(store, url).u);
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

test("localize rewrites poster and still on known hosts only, at any depth", () => {
  const store = images("/nonexistent", () => {}, null);
  const still = "https://static.tvmaze.com/a.jpg";
  expect(
    store.localize({
      poster: URL_,
      rows: [{ item: { poster: "https://evil.example/x.png", still, plain: "http://image.tmdb.org/x.jpg" } }],
      title: "https://image.tmdb.org/not-a-poster-key",
    }),
  ).toEqual({
    poster: proxied(store, URL_).href,
    rows: [
      {
        item: {
          poster: "https://evil.example/x.png",
          still: proxied(store, still).href,
          plain: "http://image.tmdb.org/x.jpg",
        },
      },
    ],
    title: "https://image.tmdb.org/not-a-poster-key",
  });
});

test("localize leaves Temporal values intact", () => {
  const { localize } = images("/nonexistent", () => {}, null);
  const at = Temporal.Instant.fromEpochMilliseconds(0);
  expect(JSON.stringify(localize({ job: { updatedAt: at } }))).toBe(JSON.stringify({ job: { updatedAt: at } }));
});

test("without an encoder: miss fetches and stores upstream bytes, hit serves from disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  const calls = serveUpstream();
  const store = images(dir, () => {}, null);

  const first = await get(store, URL_);
  expect(first.isOk()).toBe(true);
  const path = first._unsafeUnwrap();
  expect(path.endsWith(".png")).toBe(true);
  expect((await bytesOf(path)).equals(PNG)).toBe(true);
  expect(calls).toHaveLength(1);

  const second = await get(store, URL_);
  expect(second.isOk()).toBe(true);
  expect(calls).toHaveLength(1);
  expect((await readdir(dir)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});

test("concurrent misses share one fetch", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  const calls = serveUpstream();
  const store = images(dir, () => {}, null);
  const both = await Promise.all([get(store, URL_), get(store, URL_)]);
  expect(both.every((r) => r.isOk())).toBe(true);
  expect(calls).toHaveLength(1);
});

test("unknown host is refused before any fetch", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  const calls = serveUpstream();
  const store = images(dir, () => {}, null);
  const foreign = await store.get("https://evil.example/x.png");
  expect(foreign._unsafeUnwrapErr().scope).toBe("not-found");
  expect(calls).toHaveLength(0);
});

test.if(Bun.which("ffmpeg") !== null)("with ffmpeg: stored as avif", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  serveUpstream();
  const r = await get(
    images(dir, () => {}),
    URL_,
  );
  expect(r.isOk()).toBe(true);
  const path = r._unsafeUnwrap();
  expect(path.endsWith(".avif")).toBe(true);
  expect((await bytesOf(path)).subarray(4, 12).toString()).toBe("ftypavif");
});
