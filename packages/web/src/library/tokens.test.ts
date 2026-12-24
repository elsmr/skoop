/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields the filters read */
import { expect, test } from "bun:test";
import { facets } from "./filters";
import type { Title } from "./model";
import { parseTokens, shelfPath, suggest } from "./tokens";

const title = (imdbId: string, kind: "movie" | "series", year: number, item: Record<string, unknown>) =>
  ({
    imdbId,
    title: imdbId,
    kind,
    year,
    item: { imdbId, kind, title: imdbId, year, ...item },
    downloads: [],
    follows: [],
    indexing: [],
  }) as unknown as Title;
const TITLES = [
  title("a", "movie", 2004, { genres: ["Drama"], cast: ["Mara Okafor"], directors: ["Ines Varga"], language: "fr" }),
  title("b", "movie", 2008, { genres: ["Drama", "Thriller"], directors: ["Ines Varga"], ratings: { imdb: 7.4 } }),
  title("c", "series", 2021, { genres: ["Sci-Fi", "Thriller"], cast: ["Mara Okafor"], ratings: { imdb: 8.1 } }),
];
const LIB = facets(TITLES);

test("genre, decade and watch words become shelf params, in the URL contract's names", () => {
  const p = parseTokens("thriller 2020s unwatched", LIB);
  expect(p.used).toEqual(["Thriller", "2020s", "unwatched"]);
  expect(p.rest).toBe("");
  expect(shelfPath(p)).toBe("/library?genre=Thriller&decade=2020s&watch=unwatched");
});

test("kind words pick the shelf; quality and length words use the shelf's existing params", () => {
  expect(shelfPath(parseTokens("short films 4k", LIB))).toBe("/movies?runtime=short&res=2160p");
  expect(shelfPath(parseTokens("series hdr downloading", LIB))).toBe("/series?hdr=1&active=1");
});

test("short decades resolve to the nearest century", () => {
  expect(parseTokens("80s", LIB).used).toEqual(["1980s"]);
  expect(parseTokens("1990s", LIB).used).toEqual(["1990s"]);
  expect(parseTokens("20s", LIB).used).toEqual(["2020s"]);
});

test("words that are no token stay as the title search, with their case", () => {
  const p = parseTokens("Northern drama Lights", LIB);
  expect(p.rest).toBe("Northern Lights");
  expect(shelfPath(p)).toBe("/library?genre=Drama&q=Northern+Lights");
  expect(parseTokens("north", LIB).used).toEqual([]);
});

test("a genre needs three letters of its name; repeats and later watch words do not stack", () => {
  expect(parseTokens("th", LIB).used).toEqual([]);
  const p = parseTokens("thr thriller unwatched watched", LIB);
  expect(p.used).toEqual(["Thriller", "watched"]);
  expect(shelfPath(p)).toBe("/library?genre=Thriller&watch=watched");
});

test("qualifiers map to the shelf's URL params, keys in any case, values to the library's spelling", () => {
  const q =
    'GENRE:drama -genre:Thriller decade:2000s lang:FR imdb:>7 cast:"mara okafor" Director:"Ines Varga" is:progress type:movie res:4k';
  expect(shelfPath(parseTokens(q, LIB))).toBe(
    "/movies?genre=Drama&nogenre=Thriller&decade=2000s&lang=fr&imdb=7&cast=Mara+Okafor&director=Ines+Varga&watch=progress&res=2160p",
  );
  expect(shelfPath(parseTokens("rating:8 is:downloading type:series", LIB))).toBe("/series?imdb=8&active=1");
});

test("each qualifier and shorthand word is a highlighted span; plain words are not", () => {
  const q = 'north genre:Drama cast:"Mara Okafor" 2000s';
  const spans = parseTokens(q, LIB).spans.map((s) => q.slice(s.from, s.to));
  expect(spans).toEqual(["genre:Drama", 'cast:"Mara Okafor"', "2000s"]);
});

test("unknown keys are plain text; a known key still being typed is neither filter nor title search", () => {
  const p = parseTokens("foo:bar north", LIB);
  expect(p.used).toEqual([]);
  expect(p.rest).toBe("foo:bar north");
  const typing = parseTokens('north genre: decade:20 director:"Ines', LIB);
  expect(typing.used).toEqual([]);
  expect(typing.rest).toBe("north");
  expect(typing.pending).toBe(true);
  expect(parseTokens("-decade:2000s", LIB).rest).toBe("-decade:2000s");
  expect(parseTokens('"Northern Lights"', LIB).rest).toBe("Northern Lights");
});

const at = (q: string) => suggest(q, q.length, TITLES, LIB);
const inserts = (q: string) => at(q)?.items.map((s) => s.insert);

test("a key prefix suggests the key", () => {
  expect(inserts("gen")).toEqual(["genre:"]);
  expect(inserts("di")).toEqual(["director:"]);
  expect(at("g")).toBeUndefined();
});

test("after key: the library's values come with their counts, filtered as you type", () => {
  expect(at("genre:")?.items.map((s) => [s.insert, s.count])).toEqual([
    ["genre:Drama", 2],
    ["genre:Sci-Fi", 1],
    ["genre:Thriller", 2],
  ]);
  expect(at('north director:"In')).toEqual({
    from: 6,
    to: 18,
    items: [{ insert: 'director:"Ines Varga"', label: "Ines Varga", count: 2 }],
  });
  expect(inserts("decade:")).toEqual(["decade:2020s", "decade:2000s"]);
  expect(at("rating:")?.items.map((s) => [s.insert, s.count])).toEqual([
    ["rating:6", 2],
    ["rating:7", 2],
    ["rating:8", 1],
  ]);
  expect(inserts("is:un")).toEqual(["is:unwatched"]);
});

test("a value already in the query is not offered again", () => {
  expect(inserts("genre:Drama genre:")).toEqual(["genre:Sci-Fi", "genre:Thriller"]);
});

test("a bare word that starts a value suggests its qualified form", () => {
  expect(inserts("dra")).toEqual(["genre:Drama"]);
  expect(inserts("var")).toEqual(['director:"Ines Varga"']);
});

test("the caret picks the word; a completed qualifier offers nothing", () => {
  expect(suggest("gen north", 3, TITLES, LIB)?.items.map((s) => s.insert)).toEqual(["genre:"]);
  expect(suggest("gen north", 9, TITLES, LIB)).toBeUndefined();
  expect(at("genre:Drama")).toBeUndefined();
  expect(at("north ")).toBeUndefined();
});
