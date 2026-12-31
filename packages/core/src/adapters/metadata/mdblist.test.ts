import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { mdblist } from "./mdblist";
import "../../test";

afterEach(() => mock.restore());

const serve = (status: number, body: unknown) =>
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(Response.json(body, { status })), { preconnect: fetch.preconnect }),
  );

test("ratings come from the imdb and tomatoes sources; null and zero are absent", async () => {
  serve(200, {
    id: 1,
    imdb_id: "tt3566834",
    title: "A Minecraft Movie",
    year: 2025,
    type: "movie",
    ratings: [
      { source: "imdb", value: 5.6, score: 56, votes: 167554 },
      { source: "metacritic", value: 45 },
      { source: "tomatoes", value: 47 },
      { source: "tomatoesaudience", value: null },
      { source: "tmdb", value: 0 },
    ],
    ids: { tmdb: 950387 },
  });
  const item = (await mdblist({ api_key: "k" }).get("tt3566834", "movie"))._unsafeUnwrap();
  expect(item).toEqual({
    imdbId: "tt3566834",
    kind: "movie",
    title: "A Minecraft Movie",
    year: 2025,
    ratings: { imdb: 5.6, rottenTomatoes: 47 },
    ids: { tmdb: 950387 },
  });
});

test("404 is not found, not a failure", async () => {
  serve(404, { error: "not found" });
  expect((await mdblist({ api_key: "k" }).get("tt0000001", "movie"))._unsafeUnwrap()).toBeUndefined();
});

test("a field of another shape, or one nobody knows, does not fail the lookup", async () => {
  serve(200, {
    id: "x",
    imdb_id: null,
    title: "Vellmar",
    year: "1979",
    type: "show",
    ratings: [null, { source: 3 }, { source: "imdb", value: "8.1" }, { source: "tomatoes", value: "n/a" }],
    ids: { tmdb: { id: 1 }, mdblist: "0b1c" },
    next_episode: null,
    new_thing: [[]],
  });
  const p = mdblist({ api_key: "k" });
  expect((await p.get("tt0000002", "series"))._unsafeUnwrap()).toEqual({
    imdbId: "tt0000002",
    kind: "series",
    title: "Vellmar",
    year: 1979,
    ratings: { imdb: 8.1 },
    ids: {},
  });
  expect(await p.test()).toMatchObject({ ok: true });
});

test("the check says why MDBList did not answer; only a 401 is about the key", async () => {
  const p = mdblist({ api_key: "k" });
  serve(401, { error: "Invalid API key" });
  expect(await p.test()).toMatchObject({ ok: false, code: "key_refused" });
  serve(429, { error: "Daily API limit exceeded!" });
  expect(await p.test()).toEqual({
    name: "mdblist",
    ok: false,
    detail: "mdblist: HTTP 429: Daily API limit exceeded!",
  });
  serve(403, { error: "Account blocked" });
  expect(await p.test()).toEqual({ name: "mdblist", ok: false, detail: "mdblist: HTTP 403: Account blocked" });
  serve(200, { response: false });
  expect((await p.test()).detail).toContain("no title or type in it, only: response");
});
