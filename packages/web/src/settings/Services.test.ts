import { expect, test } from "bun:test";
import { putBack } from "./Services";

const all = ["tmdb", "omdb", "mdblist", "tvmaze", "cinemeta"];

test("a service that returns is asked where it was by default, in an order of one's own as well", () => {
  expect(putBack(["omdb", "tvmaze", "cinemeta"], "tmdb", all)).toEqual(["tmdb", "omdb", "tvmaze", "cinemeta"]);
  expect(putBack(["cinemeta", "tmdb"], "omdb", all)).toEqual(["omdb", "cinemeta", "tmdb"]);
  expect(putBack(["subdl"], "opensubtitles", ["subdl", "opensubtitles"])).toEqual(["subdl", "opensubtitles"]);
});
