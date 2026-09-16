import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { cinemeta } from "./cinemeta";
import "../../test";

afterEach(() => mock.restore());

const serve = (body: unknown) =>
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(Response.json(body)), { preconnect: fetch.preconnect }),
  );

test("null fields from cinemeta are treated as absent", async () => {
  serve({
    meta: {
      imdb_id: "tt0000001",
      type: "movie",
      name: "Harbor Lights",
      year: "2017",
      released: null,
      runtime: null,
      description: null,
      poster: null,
      imdbRating: null,
      genre: null,
      videos: [{ season: 1, episode: 1, name: null, released: null, thumbnail: null, overview: null }],
    },
  });
  const item = (await cinemeta.get("tt0000001"))._unsafeUnwrap();
  expect(item).toMatchObject({ imdbId: "tt0000001", title: "Harbor Lights", year: 2017 });
  expect(item?.overview).toBeUndefined();
  expect(item?.poster).toBeUndefined();
  expect(item?.released).toBeUndefined();
  expect((await cinemeta.episodes("tt0000001"))._unsafeUnwrap()).toEqual([
    { season: 1, episode: 1, title: undefined, aired: undefined, still: undefined, overview: undefined },
  ]);
});
