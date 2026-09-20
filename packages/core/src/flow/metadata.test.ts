import { expect, test } from "bun:test";
import type { Images } from "../adapters";
import { errAsync, fail, okAsync } from "../result";
import type { ImdbId, MediaItem, Metadata } from "../types";
import { openDb } from "../db";
import { cached, merge, metadataService } from "./metadata";
import "../test";

const item = (id: ImdbId, extra: Partial<MediaItem> = {}): MediaItem => ({
  imdbId: id,
  kind: "movie",
  title: "Harbor Lights",
  ids: {},
  ...extra,
});

const provider = (name: string, results: MediaItem[], failSearch = false): Metadata => ({
  name,
  kinds: ["movie", "show"],
  search: () => (failSearch ? errAsync(fail(name, "down")) : okAsync(results)),
  get: () => okAsync(results[0]),
  episodes: () => okAsync([]),
  test: () => Promise.resolve({ name, ok: true }),
});

test("merge fills gaps without overriding identity", () => {
  const m = merge(
    item("tt1", { title: "A", year: 2001, ids: { tmdb: 1 } }),
    item("tt1", { title: "B", runtimeMin: 90, ids: { tvdb: 2, tmdb: 9 } }),
  );
  expect(m).toMatchObject({ title: "A", year: 2001, runtimeMin: 90, ids: { tmdb: 1, tvdb: 2 } });
});

test("search merges by imdb id and survives a failing provider", async () => {
  const failures: string[] = [];
  const svc = metadataService(
    [
      provider("p1", [item("tt1", { year: 2001 })], true),
      provider("p2", [item("tt1", { runtimeMin: 90 }), item("tt2")]),
    ],
    (f) => failures.push(f.scope),
  );
  expect(await svc.search("x")).toBeOk([
    expect.objectContaining({ imdbId: "tt1", runtimeMin: 90 }),
    expect.objectContaining({ imdbId: "tt2" }),
  ]);
  expect(failures).toEqual(["p1"]);
});

const tt1: ImdbId = "tt1";

test("cached: get hits providers once per id, refresh bypasses, search never caches", async () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const calls = { get: 0, search: 0 };
  const svc = metadataService([
    {
      ...provider("p1", [item("tt1", { runtimeMin: 90 })]),
      get: () => (calls.get++, okAsync(item("tt1", { runtimeMin: 90 }))),
      search: () => (calls.search++, okAsync([item("tt1")])),
    },
  ]);

  const c = cached(db, svc);
  await c.search("x");
  expect(await c.get(tt1)).toBeOk(expect.objectContaining({ runtimeMin: 90 }));
  expect(await c.get(tt1)).toBeOk(expect.objectContaining({ runtimeMin: 90 }));
  expect(calls).toEqual({ get: 1, search: 1 });

  await c.fresh(tt1);
  expect(calls.get).toBe(2);
});

test("get without a kind: asked as a movie, then as what an untyped provider says it is", async () => {
  const asked: string[] = [];
  const typed: Metadata = {
    ...provider("typed", []),
    get: (id, kind) => {
      asked.push(kind);
      return okAsync(kind === "show" ? item(id, { kind: "show", poster: "p" }) : undefined);
    },
  };
  const untyped: Metadata = {
    ...provider("untyped", []),
    get: (id) => okAsync(item(id, { kind: "show", year: 2011 })),
  };
  const svc = metadataService([typed, untyped]);
  expect(await svc.get("tt1")).toBeOk(expect.objectContaining({ kind: "show", year: 2011, poster: "p" }));
  expect(asked).toEqual(["movie", "show"]);
  asked.length = 0;
  expect(await svc.get("tt1", "show")).toBeOk(expect.objectContaining({ poster: "p" }));
  expect(asked).toEqual(["show"]);
});

test("cached: the poster is fetched before the row is written, and survives a refresh", async () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const fetched: string[] = [];
  const store: Images = {
    poster: (i) => {
      if (i.poster) fetched.push(i.poster);
      return okAsync(i.poster ? { ...i, posterFile: `${i.imdbId}-abcdef01.avif` } : i);
    },
    posterPath: () => errAsync(fail("not-found", "")),
    cache: () => undefined,
    cachedPath: () => errAsync(fail("not-found", "")),
  };
  const svc = metadataService([provider("p1", [item("tt1", { poster: "https://image.tmdb.org/p.jpg" })])]);

  const c = cached(db, svc, () => {}, store);
  expect(await c.get(tt1)).toBeOk(expect.objectContaining({ posterFile: "tt1-abcdef01.avif" }));
  expect(await c.fresh(tt1)).toBeOk(expect.objectContaining({ posterFile: "tt1-abcdef01.avif" }));
  expect(fetched).toHaveLength(2);

  // Without a store the file name from the previous row is kept.
  expect(await cached(db, svc).fresh(tt1)).toBeOk(expect.objectContaining({ posterFile: "tt1-abcdef01.avif" }));
  expect(await c.poster(tt1)).toBeOk(expect.objectContaining({ posterFile: "tt1-abcdef01.avif" }));
});
