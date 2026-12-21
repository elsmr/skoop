import { expect, test } from "bun:test";
import { NO_FILTERS } from "./library/filters";
import { HOME, LIBRARY, libraryPath, parseLibrary, playPath, tabOf } from "./routes";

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

test("the shelf's own filters round-trip under the names other pages link with", () => {
  const s = {
    tab: "all" as const,
    f: {
      ...NO_FILTERS,
      genres: ["Thriller"],
      noGenres: ["Horror", "Science Fiction"],
      decades: ["2010s", "2020s"],
      cast: "Mara Lind",
      director: "Jonas Veld",
      watch: "unwatched" as const,
    },
    sort: "title" as const,
    q: "",
  };
  const url = libraryPath(s);
  expect(url).toBe(
    "/library?genre=Thriller&nogenre=Horror&nogenre=Science+Fiction&decade=2010s&decade=2020s&cast=Mara+Lind&director=Jonas+Veld&watch=unwatched",
  );
  const u = new URL(url, "http://x");
  expect(parseLibrary(u.pathname, u.search.slice(1))).toEqual(s);
  expect(parseLibrary("/movies", "decade=2020&decade=20s&watch=later&cast=&director=").f).toEqual({
    ...NO_FILTERS,
    language: undefined,
    imdb: undefined,
    rt: undefined,
    size: undefined,
    cast: undefined,
    director: undefined,
    watch: undefined,
  });
});

test("defaults produce a bare path and unknown values fall back", () => {
  expect(libraryPath(parseLibrary("/library", ""))).toBe("/library");
  expect(parseLibrary("/series", "sort=bogus&from=1800&imdb=11&runtime=epic").sort).toBe("title");
  expect(parseLibrary("/series", "sort=bogus&from=1800&imdb=11&runtime=epic&res=8k&size=huge").f).toEqual({
    ...NO_FILTERS,
    language: undefined,
    imdb: undefined,
    rt: undefined,
    size: undefined,
    cast: undefined,
    director: undefined,
    watch: undefined,
  });
  expect(parseLibrary("/nope", "").tab).toBe("all");
});

test("home is no shelf; the library, movies and series are", () => {
  expect(tabOf(HOME)).toBeUndefined();
  expect(LIBRARY).toBe("/library");
  expect([LIBRARY, "/movies", "/series"].map(tabOf)).toEqual(["all", "movie", "series"]);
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
