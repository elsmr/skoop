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
  const item = (await cinemeta.get("tt0000001", "movie"))._unsafeUnwrap();
  expect(item).toMatchObject({ imdbId: "tt0000001", title: "Harbor Lights", year: 2017 });
  expect(item?.overview).toBeUndefined();
  expect(item?.poster).toBeUndefined();
  expect(item?.released).toBeUndefined();
  expect((await cinemeta.episodes("tt0000001"))._unsafeUnwrap()).toEqual([
    { season: 1, episode: 1, title: undefined, aired: undefined, still: undefined, overview: undefined },
  ]);
});

test("a show asked for as a movie is Cinemeta's stub: not found under that kind, found under series", async () => {
  const calls: string[] = [];
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: string | URL | Request) => {
        const url = new URL(input instanceof Request ? input.url : input);
        calls.push(url.pathname);
        return Promise.resolve(
          Response.json(
            url.pathname.includes("/meta/movie/")
              ? { meta: { id: "tt0944947", type: "movie", name: "Game of Thrones", releaseInfo: "2011–2019" } }
              : { meta: { imdb_id: "tt0944947", type: "series", name: "Game of Thrones", year: "2011" } },
          ),
        );
      },
      { preconnect: fetch.preconnect },
    ),
  );
  expect((await cinemeta.get("tt0944947", "movie"))._unsafeUnwrap()).toBeUndefined();
  const show = (await cinemeta.get("tt0944947", "series"))._unsafeUnwrap();
  expect(show).toMatchObject({ imdbId: "tt0944947", kind: "series", title: "Game of Thrones", year: 2011 });
  expect(calls).toEqual(["/meta/movie/tt0944947.json", "/meta/series/tt0944947.json"]);
});
