import { expect, test } from "bun:test";
import { NO_FILTERS } from "./library/filters";
import { libraryPath, parseLibrary, playPath } from "./routes";

test("library state round-trips through the URL", () => {
  const s = {
    tab: "movie" as const,
    f: {
      ...NO_FILTERS,
      active: true,
      noSubs: true,
      years: { from: 1990, to: 1999 },
      imdb: 7,
      rt: 75,
      runtime: ["long" as const],
      genres: ["Drama", "Science Fiction"],
      language: "en",
      status: ["ended" as const],
      missing: true,
      resolution: ["2160p" as const],
      hdr: true,
      size: "large" as const,
    },
    sort: "imdb" as const,
    q: "alien 3",
  };
  const url = libraryPath(s);
  expect(url).toBe(
    "/movies?sort=imdb&q=alien+3&active=1&nosubs=1&from=1990&to=1999&imdb=7&rt=75&runtime=long&genre=Drama&genre=Science+Fiction&lang=en&status=ended&missing=1&hdr=1&res=2160p&size=large",
  );
  const u = new URL(url, "http://x");
  expect(parseLibrary(u.pathname, u.search.slice(1))).toEqual(s);
});

test("defaults produce a bare path and unknown values fall back", () => {
  expect(libraryPath(parseLibrary("/", ""))).toBe("/");
  expect(parseLibrary("/series", "sort=bogus&from=1800&imdb=11&runtime=epic").sort).toBe("title");
  expect(parseLibrary("/series", "sort=bogus&from=1800&imdb=11&runtime=epic&res=8k&size=huge").f).toEqual({
    ...NO_FILTERS,
    language: undefined,
    imdb: undefined,
    rt: undefined,
    size: undefined,
  });
  expect(parseLibrary("/nope", "").tab).toBe("all");
});

test("play path: whole seconds, 0 meaning from the beginning, absent meaning resume", () => {
  expect(playPath("tt1", "S01E02")).toBe("/title/tt1/play/S01E02");
  expect(playPath("tt1", "movie", { at: 0 })).toBe("/title/tt1/play/movie?t=0");
  expect(playPath("tt1", "movie", { at: 61.9 })).toBe("/title/tt1/play/movie?t=61");
  expect(playPath("tt1", "movie", { on: "tv 1" })).toBe("/title/tt1/play/movie?on=tv+1");
});

test("play path: picked tracks travel as a and s, null s meaning subtitles off", () => {
  expect(playPath("tt1", "movie", { audio: 1, sub: "e4" })).toBe("/title/tt1/play/movie?a=1&s=e4");
  expect(playPath("tt1", "movie", { sub: null })).toBe("/title/tt1/play/movie?s=");
  expect(playPath("tt1", "movie", { audio: 0 })).toBe("/title/tt1/play/movie?a=0");
});
