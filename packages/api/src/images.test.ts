import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { images, localize } from "./images";

afterEach(() => mock.restore());

const URL_ = "https://image.tmdb.org/t/p/w342/x.jpg";
// 1×1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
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
  const still = "https://static.tvmaze.com/a.jpg";
  expect(
    localize({
      poster: URL_,
      rows: [{ item: { poster: "https://evil.example/x.png", still, plain: "http://image.tmdb.org/x.jpg" } }],
      title: "https://image.tmdb.org/not-a-poster-key",
    }),
  ).toEqual({
    poster: `/api/images?u=${encodeURIComponent(URL_)}`,
    rows: [
      {
        item: {
          poster: "https://evil.example/x.png",
          still: `/api/images?u=${encodeURIComponent(still)}`,
          plain: "http://image.tmdb.org/x.jpg",
        },
      },
    ],
    title: "https://image.tmdb.org/not-a-poster-key",
  });
});

test("localize leaves Temporal values intact", () => {
  const at = Temporal.Instant.fromEpochMilliseconds(0);
  expect(JSON.stringify(localize({ job: { updatedAt: at } }))).toBe(JSON.stringify({ job: { updatedAt: at } }));
});

test("without an encoder: miss fetches and stores upstream bytes, hit serves from disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  const calls = serveUpstream();
  const store = images(dir, () => {}, null);

  const first = await store.get(URL_);
  expect(first.isOk()).toBe(true);
  const res = first._unsafeUnwrap();
  expect(res.headers.get("cache-control")).toContain("immutable");
  expect(res.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
  expect(calls).toHaveLength(1);

  const second = await store.get(URL_);
  expect(second.isOk()).toBe(true);
  expect(calls).toHaveLength(1);
  expect((await readdir(dir)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});

test("concurrent misses share one fetch", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  const calls = serveUpstream();
  const store = images(dir, () => {}, null);
  const both = await Promise.all([store.get(URL_), store.get(URL_)]);
  expect(both.every((r) => r.isOk())).toBe(true);
  expect(calls).toHaveLength(1);
});

test("unknown host is refused before any fetch", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  const calls = serveUpstream();
  const r = await images(dir, () => {}, null).get("https://evil.example/x.png");
  expect(r.isErr()).toBe(true);
  expect(r._unsafeUnwrapErr().scope).toBe("api");
  expect(calls).toHaveLength(0);
});

test.if(Bun.which("ffmpeg") !== null)("with ffmpeg: stored as avif", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-img-"));
  serveUpstream();
  const r = await images(dir, () => {}).get(URL_);
  expect(r.isOk()).toBe(true);
  const res = r._unsafeUnwrap();
  expect(res.headers.get("content-type")).toBe("image/avif");
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(4, 12).toString()).toBe("ftypavif");
});
