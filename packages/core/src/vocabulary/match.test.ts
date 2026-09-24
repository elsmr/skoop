import { expect, test } from "bun:test";
import type { ImdbId, MediaItem } from "@skoop/contract";
import { confident, dice, levenshtein, loose, looseVariants, norm, plausible, rankMatches } from "./match";

const item = (id: ImdbId, title: string, year?: number): MediaItem => ({
  imdbId: id,
  kind: "movie",
  title,
  year,
  ids: {},
});

test("norm strips diacritics, punctuation and maps &", () => {
  expect(norm("Pokémon: The First Movie - Mewtwo Strikes Back")).toBe("pokemon the first movie mewtwo strikes back");
  expect(norm("Fast & Furious")).toBe("fast and furious");
  expect(norm("Ｆullwidth")).toBe("fullwidth");
});

test("loose handles leet and confusables but leaves numbers alone", () => {
  expect(loose("PLUR1BUS")).toBe(loose("Pluribus"));
  expect(looseVariants("SE7EN").has(loose("Seven"))).toBe(true);
  expect(looseVariants("SE7EN").has(loose("Seten"))).toBe(true);
  expect(loose("1917")).toBe(loose("1917"));
  expect(loose("1917")).not.toBe(loose("igit"));
});

test("similarity primitives", () => {
  expect(levenshtein("kitten", "sitting")).toBe(3);
  expect(dice("night", "nacht")).toBeLessThan(0.5);
  expect(dice("harbor lights", "harbor light")).toBeGreaterThan(0.9);
});

test("accepts exact title with diacritic and punctuation differences", () => {
  const items = [
    item("tt1", "Pokémon: The First Movie - Mewtwo Strikes Back", 1998),
    item("tt2", "Pokémon the Movie 2000", 1999),
  ];
  expect(confident("Pokemon The First Movie Mewtwo Strikes Back", 1998, items)?.imdbId).toBe("tt1");
});

test("accepts show title as prefix of a season-subtitled release", () => {
  const items = [item("tt1", "Mythic Quest", 2020), item("tt2", "Mythic", 2010)];
  expect(confident("mythic quest ravens banquet", undefined, items)?.imdbId).toBe("tt1");
});

test("leet match alone is not enough; with the year it is", () => {
  const items = [item("tt1", "Pluribus", 2025), item("tt2", "Plures", 2001)];
  expect(confident("PLUR1BUS", undefined, items)).toBeUndefined();
  expect(confident("PLUR1BUS", 2025, items)?.imdbId).toBe("tt1");
  expect(plausible("PLUR1BUS", items)?.imdbId).toBe("tt1");
});

test("near-duplicates stay ambiguous", () => {
  const remakes = [item("tt1", "Harbor Lights", 1969), item("tt2", "Harbor Lights", 1970)];
  expect(confident("Harbor Lights", undefined, remakes)).toBeUndefined();
  expect(confident("Harbor Lights", 1969, remakes)?.imdbId).toBe("tt1");
  const sequels = [item("tt1", "Harbor Lights", 2017), item("tt2", "Harbor Lights Reloaded", 2019)];
  expect(confident("Harbor Lights", 2017, sequels)?.imdbId).toBe("tt1");
  expect(confident("Harbor Nights", 2017, sequels)).toBeUndefined();
});

test("wrong year is penalized below acceptance", () => {
  expect(confident("Harbor Lights", 1990, [item("tt1", "Harbor Lights", 2017)])).toBeUndefined();
  expect(rankMatches("Harbor Lights", 1990, [item("tt1", "Harbor Lights", 2017)])[0]?.reasons).toContain(
    "year off by 27 -30",
  );
});
