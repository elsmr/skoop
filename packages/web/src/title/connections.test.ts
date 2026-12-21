import { expect, test } from "bun:test";
import type { CardTitle } from "@skoop/contract";
import type { Title } from "@/library/model";
import { alike, bandOf, connectionPath, sharing, strongest } from "./connections";

const title = (imdbId: `tt${string}`, item: Partial<CardTitle> = {}): Title => ({
  imdbId,
  kind: "movie",
  title: imdbId,
  year: item.year,
  item: { imdbId, kind: "movie", title: imdbId, ...item },
  onDisk: true,
  pending: false,
  downloads: [],
  follows: [],
  indexing: [],
});

const me = {
  imdbId: "tt0000001",
  year: 2023,
  genres: ["Thriller", "Sci-Fi"],
  cast: ["Mara Lind", "Joel Okafor"],
  directors: ["Jonas Veld"],
  language: "en",
  ratings: { imdb: 8.2 },
} as const satisfies Partial<CardTitle>;
const self = title(me.imdbId, { ...me, genres: [...me.genres], cast: [...me.cast], directors: [...me.directors] });
const lib = [
  self,
  title("tt0000002", { year: 2024, genres: ["Sci-Fi"], directors: ["Jonas Veld"], ratings: { imdb: 7.6 } }),
  title("tt0000003", { year: 2019, genres: ["Thriller", "Sci-Fi"], cast: ["Joel Okafor"], ratings: { imdb: 8.5 } }),
  title("tt0000004", { year: 2021, genres: ["Drama"], cast: ["Joel Okafor"], language: "en", ratings: { imdb: 6 } }),
  title("tt0000005", { year: 2005, genres: ["Thriller"], directors: [], ratings: { imdb: 7.1 } }),
];
const ids = (ts: Title[]) => ts.map((t) => t.imdbId);

test("a rating falls in the band at or below it", () => {
  expect([8.2, 7.9, 7.0, 6.9, undefined].map(bandOf)).toEqual([8, 7.5, 7, undefined, undefined]);
});

test("titles sharing a value leave out the title itself", () => {
  expect(ids(sharing(lib, self.imdbId, { kind: "decade", value: "2020s" }))).toEqual(["tt0000002", "tt0000004"]);
  expect(ids(sharing(lib, self.imdbId, { kind: "genre", value: "Thriller" }))).toEqual(["tt0000003", "tt0000005"]);
  expect(ids(sharing(lib, self.imdbId, { kind: "imdb", value: "8" }))).toEqual(["tt0000003"]);
  expect(ids(sharing(lib, self.imdbId, { kind: "cast", value: "Joel Okafor" }))).toEqual(["tt0000003", "tt0000004"]);
  expect(ids(sharing(lib, self.imdbId, { kind: "director", value: "Jonas Veld" }))).toEqual(["tt0000002"]);
  expect(ids(sharing(lib, self.imdbId, { kind: "lang", value: "en" }))).toEqual(["tt0000004"]);
});

test("a connection opens the library shelf with the URL contract's parameter", () => {
  expect(connectionPath({ kind: "decade", value: "2020s" })).toBe("/library?decade=2020s");
  expect(connectionPath({ kind: "imdb", value: "7.5" })).toBe("/library?imdb=7.5");
  expect(connectionPath({ kind: "cast", value: "Mara Lind" })).toBe("/library?cast=Mara+Lind");
  expect(connectionPath({ kind: "director", value: "Jonas Veld" })).toBe("/library?director=Jonas+Veld");
});

test("the strongest connection is a director with other titles, else the cast member with the most", () => {
  expect(strongest(lib, self.item ?? me)?.link).toEqual({ kind: "director", value: "Jonas Veld" });
  const noDirector = { ...me, cast: [...me.cast], directors: [] };
  const s = strongest(lib, noDirector);
  expect(s?.link).toEqual({ kind: "cast", value: "Joel Okafor" });
  expect(ids(s?.titles ?? [])).toEqual(["tt0000003", "tt0000004"]);
  expect(strongest(lib, { imdbId: "tt0000005", directors: [] })).toBeUndefined();
});

test("alike titles share the most genres first, then rate highest, without the ones already shown", () => {
  expect(ids(alike(lib, self.item ?? me, new Set()))).toEqual(["tt0000003", "tt0000002", "tt0000005"]);
  expect(ids(alike(lib, self.item ?? me, new Set(["tt0000003"])))).toEqual(["tt0000002", "tt0000005"]);
});
