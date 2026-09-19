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
