import { expect, test } from "bun:test";
import { onPoster } from "./Marks";

test("a poster gets the first two picks the title has a score for", () => {
  const r = { imdb: 7.4, rottenTomatoes: 81, tmdb: 7.9 };
  expect(onPoster(undefined, r)).toEqual(["imdb", "rottenTomatoes"]);
  expect(onPoster(["tmdb", "imdb", "rottenTomatoes"], r)).toEqual(["tmdb", "imdb"]);
  expect(onPoster(["imdb", "rottenTomatoes", "tmdb"], { imdb: 7.4, tmdb: 7.9 })).toEqual(["imdb", "tmdb"]);
  expect(onPoster(["tmdb"], { imdb: 7.4 })).toEqual([]);
  expect(onPoster(undefined, undefined)).toEqual([]);
});
