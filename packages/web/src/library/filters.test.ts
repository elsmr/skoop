/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields view reads */
import { expect, test } from "bun:test";
import { activeFilterCount, NO_FILTERS, view } from "./filters";
import type { Title } from "./model";

const title = (imdbId: string, year: number) =>
  ({ imdbId, title: imdbId, year, kind: "movie", downloads: [], follows: [], indexing: [] }) as unknown as Title;
const titles = [title("tt1", 2001), title("tt2", 2010), title("tt3", 2030)];

test("a year range is one filter and keeps only titles inside it", () => {
  const f = { ...NO_FILTERS, years: { from: 2005, to: 2020 } };
  expect(activeFilterCount(NO_FILTERS)).toBe(0);
  expect(activeFilterCount(f)).toBe(1);
  expect(view(titles, "all", f, "title", "").map((t) => t.imdbId)).toEqual(["tt2"]);
});

test("tab and search narrow the view without counting as filters", () => {
  expect(view(titles, "series", NO_FILTERS, "title", "")).toEqual([]);
  expect(view(titles, "all", NO_FILTERS, "year", "20").map((t) => t.imdbId)).toEqual(["tt3", "tt2", "tt1"]);
  expect(view(titles, "all", NO_FILTERS, "title", "tt3").map((t) => t.imdbId)).toEqual(["tt3"]);
});
