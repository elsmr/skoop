import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { tmdb } from "./tmdb";
import "../../test";

afterEach(() => mock.restore());

const serve = (kind: "movie" | "tv") =>
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: string | URL | Request) => {
        const url = new URL(input instanceof Request ? input.url : input);
        const found = { id: 7, title: "Harbor Lights", name: "Quiet Signal" };
        return Promise.resolve(
          Response.json(
            url.pathname.includes("/find/")
              ? { movie_results: kind === "movie" ? [found] : [], tv_results: kind === "tv" ? [found] : [] }
              : {
                  ...found,
                  external_ids: { imdb_id: "tt0000001" },
                  credits: {
                    cast: [{ name: "Tomas Brandt" }],
                    crew: [
                      { name: "Ines Varga", job: "Director" },
                      { name: "Ola Lind", job: "Screenplay" },
                    ],
                  },
                },
          ),
        );
      },
      { preconnect: fetch.preconnect },
    ),
  );

test("a movie's directors are its crew credited as Director", async () => {
  serve("movie");
  expect((await tmdb({ api_key: "k" }).get("tt0000001", "movie"))._unsafeUnwrap()).toMatchObject({
    cast: ["Tomas Brandt"],
    directors: ["Ines Varga"],
  });
});

test("a series has no directors: its crew is a season's", async () => {
  serve("tv");
  const show = (await tmdb({ api_key: "k" }).get("tt0000001", "series"))._unsafeUnwrap();
  expect(show).toMatchObject({ kind: "series", cast: ["Tomas Brandt"] });
  expect(show?.directors).toBeUndefined();
});
