/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields view reads */
import { expect, test } from "bun:test";
import type { WatchState } from "@skoop/contract";
import { cycleGenre, decadeOf, type Filters, NO_FILTERS, view } from "./filters";
import type { Title } from "./model";

const title = (imdbId: string, year: number) =>
  ({ imdbId, title: imdbId, year, kind: "movie", downloads: [], follows: [], indexing: [] }) as unknown as Title;
const titles = [title("tt1", 2001), title("tt2", 2010), title("tt3", 2030)];

test("a year range keeps only titles inside it", () => {
  const f = { ...NO_FILTERS, years: { from: 2005, to: 2020 } };
  expect(view(titles, "all", f, "title", "").map((t) => t.imdbId)).toEqual(["tt2"]);
});

test("tab and search narrow the view without counting as filters", () => {
  expect(view(titles, "series", NO_FILTERS, "title", "")).toEqual([]);
  expect(view(titles, "all", NO_FILTERS, "year", "20").map((t) => t.imdbId)).toEqual(["tt3", "tt2", "tt1"]);
  expect(view(titles, "all", NO_FILTERS, "title", "tt3").map((t) => t.imdbId)).toEqual(["tt3"]);
});

const withItem = (imdbId: string, kind: "movie" | "series", item: Record<string, unknown>) =>
  ({ ...title(imdbId, Number(item.year)), kind, item: { imdbId, kind, title: imdbId, ...item } }) as unknown as Title;
const shelf = [
  withItem("a", "movie", {
    year: 2023,
    genres: ["Thriller", "Sci-Fi"],
    cast: ["Mara Lind"],
    directors: ["Jonas Veld"],
  }),
  withItem("b", "movie", { year: 2017, genres: ["Mystery", "Thriller"], cast: ["Piet Moor"], directors: [] }),
  withItem("c", "movie", { year: 2021, genres: ["Drama"], cast: ["Mara Lind"] }),
  withItem("d", "series", { year: 2009, genres: ["Drama", "Thriller"] }),
];
const ids = (f: Partial<Filters>, watch?: WatchState) =>
  view(shelf, "all", { ...NO_FILTERS, ...f }, "title", "", watch).map((t) => t.imdbId);

test("included genres must all match and an excluded genre removes the title", () => {
  expect(ids({ genres: ["Thriller"] })).toEqual(["a", "b", "d"]);
  expect(ids({ genres: ["Thriller", "Sci-Fi"] })).toEqual(["a"]);
  expect(ids({ genres: ["Thriller"], noGenres: ["Mystery"] })).toEqual(["a", "d"]);
  expect(ids({ noGenres: ["Thriller"] })).toEqual(["c"]);
});

test("decades combine with or, by the title's year", () => {
  expect(ids({ decades: ["2020s"] })).toEqual(["a", "c"]);
  expect(ids({ decades: ["2000s", "2010s"] })).toEqual(["b", "d"]);
  expect(decadeOf(2009)).toBe("2000s");
});

test("cast and director match one name; no credited director matches none", () => {
  expect(ids({ cast: "Mara Lind" })).toEqual(["a", "c"]);
  expect(ids({ director: "Jonas Veld" })).toEqual(["a"]);
  expect(ids({ director: "" })).toEqual(["a", "b", "c", "d"]);
});

test("watch state: a movie by its row, a series done once nothing is offered next", () => {
  const row = (imdbId: string, key: string, position: number, watched: boolean) =>
    ({ imdbId, key, position, duration: 100, watched, updatedAt: "" }) as const;
  const watch: WatchState = {
    rows: [row("a", "movie", 0, true), row("b", "movie", 30, false), row("d", "S01E01", 0, true)],
    next: { d: "S01E02" },
    hidden: {},
    resume: [],
  };
  expect(ids({ watch: "watched" }, watch)).toEqual(["a"]);
  expect(ids({ watch: "progress" }, watch)).toEqual(["b", "d"]);
  expect(ids({ watch: "unwatched" }, watch)).toEqual(["c"]);
  expect(ids({ watch: "watched" }, { ...watch, next: {} })).toEqual(["a", "d"]);
  expect(ids({ watch: "unwatched" })).toEqual(["a", "b", "c", "d"]);
});

test("a genre cycles include, exclude, clear", () => {
  const once = cycleGenre(NO_FILTERS, "Drama");
  const twice = cycleGenre(once, "Drama");
  expect([once.genres, once.noGenres]).toEqual([["Drama"], []]);
  expect([twice.genres, twice.noGenres]).toEqual([[], ["Drama"]]);
  expect(cycleGenre(twice, "Drama")).toEqual(NO_FILTERS);
});
