import { expect, test } from "bun:test";
import type { Images } from "../adapters";
import { configureLog } from "../log";
import type { ImdbId, MediaItem, Metadata } from "@skoop/contract";
import { getItem, openDb, upsertItem } from "../db";
import { cached, merge, metadataService } from "./metadata";
import { errAsync, fail, okAsync } from "@skoop/std/result";
import { unwrap } from "../test";

const item = (id: ImdbId, extra: Partial<MediaItem> = {}): MediaItem => ({
  imdbId: id,
  kind: "movie",
  title: "Harbor Lights",
  ids: {},
  ...extra,
});

const provider = (name: string, results: MediaItem[], failSearch = false): Metadata => ({
  name,
  kinds: ["movie", "series"],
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
  const failures: unknown[] = [];
  configureLog({ sinks: [(_level, _msg, fields) => failures.push(fields.scope)], level: "warn" });
  const svc = metadataService({
    metadata: [
      provider("p1", [item("tt1", { year: 2001 })], true),
      provider("p2", [item("tt1", { runtimeMin: 90 }), item("tt2")]),
    ],
  });
  expect(await svc.search("x")).toBeOk([
    expect.objectContaining({ imdbId: "tt1", runtimeMin: 90 }),
    expect.objectContaining({ imdbId: "tt2" }),
  ]);
  configureLog({ sinks: [], level: "info" });
  expect(failures).toEqual(["p1"]);
});

const tt1: ImdbId = "tt1";

test("cached: get hits providers once per id, refresh bypasses, search never caches", async () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const calls = { get: 0, search: 0 };
  const svc = metadataService({
    metadata: [
      {
        ...provider("p1", [item("tt1", { runtimeMin: 90 })]),
        get: () => (calls.get++, okAsync(item("tt1", { runtimeMin: 90 }))),
        search: () => (calls.search++, okAsync([item("tt1")])),
      },
    ],
  });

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
      return okAsync(kind === "series" ? item(id, { kind: "series", poster: "p" }) : undefined);
    },
  };
  const untyped: Metadata = {
    ...provider("untyped", []),
    get: (id) => okAsync(item(id, { kind: "series", year: 2011 })),
  };
  const svc = metadataService({ metadata: [typed, untyped] });
  expect(await svc.get("tt1")).toBeOk(expect.objectContaining({ kind: "series", year: 2011, poster: "p" }));
  expect(asked).toEqual(["movie", "series"]);
  asked.length = 0;
  expect(await svc.get("tt1", "series")).toBeOk(expect.objectContaining({ poster: "p" }));
  expect(asked).toEqual(["series"]);
});

test("cached: images are stored before the row is written, with the previous row to compare against on a refresh", async () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const seen: (string | undefined)[] = [];
  const store: Images = {
    store: (i, prev) => {
      seen.push(prev?.poster);
      return okAsync({ ...i, poster: i.poster ? `${i.imdbId}-abcdef01` : undefined });
    },
    complete: () => Promise.resolve(true),
    path: () => errAsync(fail("not-found", "")),
    cache: () => undefined,
    cachedPath: () => errAsync(fail("not-found", "")),
  };
  const svc = metadataService({
    metadata: [provider("p1", [item("tt1", { poster: "https://image.tmdb.org/p.jpg" })])],
  });

  const c = cached(db, svc, store);
  expect(await c.get(tt1)).toBeOk(expect.objectContaining({ poster: "tt1-abcdef01" }));
  expect(await c.fresh(tt1)).toBeOk(expect.objectContaining({ poster: "tt1-abcdef01" }));
  expect(seen).toEqual([undefined, "tt1-abcdef01"]);

  // Without a store the provider URL is what gets saved.
  expect(await cached(db, svc).fresh(tt1)).toBeOk(expect.objectContaining({ poster: "https://image.tmdb.org/p.jpg" }));
});

test("cached: a provider that answered is not unanswered, found or not; one that failed is", async () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  configureLog({ sinks: [], level: "error" });
  const svc = metadataService({
    metadata: [
      provider("knows", [item("tt1")]),
      provider("never-heard", []),
      { ...provider("down", [item("tt1")]), get: () => errAsync(fail("down", "timeout")) },
    ],
  });
  const c = cached(db, svc);
  expect(c.unanswered(tt1, "movie")).toBeUndefined();
  await c.fresh(tt1, "movie");
  expect(c.unanswered(tt1, "movie")).toEqual(["down"]);
  configureLog({ sinks: [], level: "info" });
});

test("cached: a movie stored without directors is read once more, then counts as answered with or without one; a series never is", async () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const svc = (directors?: string[]) =>
    cached(
      db,
      metadataService({ metadata: [provider("knows", [item("tt1", { directors }), item("tt2", { kind: "series" })])] }),
    );
  unwrap(upsertItem(db, item("tt1"), { knows: { at: "2020-01-01T00:00:00Z", found: true } }));
  unwrap(upsertItem(db, item("tt2", { kind: "series" }), { knows: { at: "2020-01-01T00:00:00Z", found: true } }));
  expect(svc().unanswered(tt1, "movie")).toEqual(["knows"]);
  expect(svc().unanswered("tt2", "series")).toEqual([]);

  await svc().fresh(tt1, "movie");
  expect(svc().unanswered(tt1, "movie")).toEqual([]);
  expect(getItem(db, tt1)).toBeOk(expect.objectContaining({ directors: [] }));

  await svc(["Ines Varga"]).fresh(tt1, "movie");
  expect(svc().unanswered(tt1, "movie")).toEqual([]);
});
