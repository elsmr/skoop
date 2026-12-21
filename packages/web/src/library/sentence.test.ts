import { expect, test } from "bun:test";
import { NO_FILTERS } from "./filters";
import { chips, heading, headingText, shelfName } from "./sentence";

const f = (patch: Partial<typeof NO_FILTERS>) => ({ ...NO_FILTERS, ...patch });
const says = (patch: Partial<typeof NO_FILTERS>, q = "", tab: "movie" | "series" | "all" = "movie") =>
  headingText(heading(tab, f(patch), q));

test("an unfiltered shelf has no sentence", () => {
  expect(heading("movie", NO_FILTERS, "")).toEqual([]);
});

test("the heading is the sentence, each word naming the facet it opens", () => {
  const parts = heading(
    "movie",
    f({ watch: "unwatched", genres: ["Drama"], noGenres: ["Horror"], decades: ["2000s"] }),
    "",
  );
  expect(headingText(parts)).toBe("Unwatched Drama films without Horror from the 2000s");
  expect(parts.map((p) => p.facet)).toEqual(["watch", "genre", "kind", "genre", "time"]);
});

test("genres say what is in and what is out, and never drop an exclusion", () => {
  expect(says({ genres: ["Thriller", "Drama"] })).toBe("Thriller & Drama films");
  expect(says({ noGenres: ["Horror", "Comedy"] })).toBe("Films without Horror or Comedy");
});

test("decades combine with or; a year range reads when no decade is set", () => {
  expect(says({ decades: ["2010s", "2020s"] })).toBe("Films from the 2010s or 2020s");
  expect(says({ years: { from: 1990, to: 1999 } })).toBe("Films 1990–1999");
  expect(says({ years: { from: 1990 } })).toBe("Films 1990 on");
});

test("people, rating, language and length show as words", () => {
  expect(says({ cast: "Mara Lind", director: "Jonas Veld", imdb: 8, language: "fr", runtime: ["short"] })).toBe(
    "Films with Mara Lind by Jonas Veld rated 8+ in French under 90 min",
  );
});

test("values without a word are listed, and a title query is quoted", () => {
  expect(says({ active: true, hdr: true, resolution: ["2160p"] }, "moon", "series")).toBe(
    "Series, downloading, 4K, HDR matching “moon”",
  );
});

test("every changed value is a chip whose removal leaves the rest", () => {
  const set = f({ watch: "unwatched", genres: ["Thriller"], noGenres: ["Horror"], decades: ["2020s"], hdr: true });
  const all = chips(set, "moon");
  expect(all.map((c) => c.label)).toEqual(["unwatched", "Thriller", "not Horror", "2020s", "“moon”", "HDR"]);
  expect(all[2]?.without).toEqual({ f: { ...set, noGenres: [] }, q: "moon" });
  expect(all[4]?.without).toEqual({ f: set, q: "" });
  expect(chips(NO_FILTERS, "")).toEqual([]);
});

test("a saved shelf is named for its chips and never twice the same", () => {
  const c = chips(f({ genres: ["Thriller"], noGenres: ["Horror"] }), "");
  expect(shelfName("movie", c, [])).toBe("Movies · Thriller · not Horror");
  expect(shelfName("movie", c, ["Movies · Thriller · not Horror"])).toBe("Movies · Thriller · not Horror (2)");
  expect(shelfName("movie", c, ["Movies · Thriller · not Horror", "Movies · Thriller · not Horror (2)"])).toBe(
    "Movies · Thriller · not Horror (3)",
  );
});
