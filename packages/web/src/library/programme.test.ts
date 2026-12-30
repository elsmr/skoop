/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields the programme reads */
import { expect, test } from "bun:test";
import type { DownloadRow, WatchState } from "@skoop/contract";
import { programme, why } from "./programme";
import type { Title } from "./model";

const NOW = Date.parse("2024-06-10T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const title = (imdbId: string, o: Partial<Title> & { genres?: string[]; imdb?: number; runtimeMin?: number } = {}) =>
  ({
    imdbId,
    kind: "movie",
    title: imdbId,
    onDisk: true,
    addedAt: daysAgo(30),
    pending: false,
    downloads: [],
    follows: [],
    indexing: [],
    item: { genres: o.genres, ratings: o.imdb === undefined ? undefined : { imdb: o.imdb }, runtimeMin: o.runtimeMin },
    ...o,
  }) as Title;
const downloading = (progressAt: string) =>
  ({
    id: 1,
    state: "downloading",
    createdAt: progressAt,
    progressAt,
    torrent: { progress: 0, rateDown: 0 },
  }) as DownloadRow;
const followed = { follows: [{ state: "active" }] } as Partial<Title>;
const watch = (o: Partial<WatchState> = {}): WatchState => ({ rows: [], next: {}, hidden: {}, resume: [], ...o });
const ids = (ts: readonly Title[] | undefined) => ts?.map((t) => t.imdbId);
const rowOf = (p: ReturnType<typeof programme>, id: string) => p.sections.find((s) => s.kind === "row" && s.id === id);
const items = (p: ReturnType<typeof programme>, id: string) => {
  const s = rowOf(p, id);
  return s?.kind === "row" ? ids(s.items) : undefined;
};
const opts = { spotlight: true, shelves: [], now: NOW };

const harbor = title("harbor", { genres: ["Drama"], imdb: 7.4, runtimeMin: 95, addedAt: daysAgo(3) });
const quiet = title("quiet", {
  kind: "series",
  ...followed,
  episodes: { aired: 3, owned: 3, seasons: 1, latestAired: daysAgo(2).slice(0, 10), firstOwned: "S01E01" },
  genres: ["Drama"],
  imdb: 8.1,
});
const tide = title("tide", { kind: "series", genres: ["Mystery"], downloads: [downloading(daysAgo(0))] });
const orbital = title("orbital", {
  onDisk: false,
  addedAt: undefined,
  genres: ["Sci-Fi", "Thriller"],
  downloads: [downloading(daysAgo(1))],
});
const vellmar = title("vellmar", { genres: ["Drama", "Mystery"], imdb: 8.4, runtimeMin: 131, addedAt: daysAgo(1) });
const all = [harbor, quiet, tide, orbital, vellmar];
const w = watch({ resume: ["harbor", "tide"], next: { tide: "S01E04" } });

test("the spotlight is the first of Continue watching, which keeps it", () => {
  const p = programme(all, w, opts);
  expect(p.spotlight).toMatchObject({ reason: "resume", t: { imdbId: "harbor" } });
  expect(items(p, "continue")).toEqual(["harbor", "tide", "quiet"]);
});

test("Continue watching merges resume with new episodes when the spotlight is off", () => {
  const p = programme(all, w, { ...opts, spotlight: false });
  expect(p.spotlight).toBeUndefined();
  expect(items(p, "continue")).toEqual(["harbor", "tide", "quiet"]);
});

test("a new episode the user took off Continue watching stays off until a newer one airs", () => {
  const hidden = watch({ ...w, hidden: { quiet: daysAgo(1) } });
  const p = programme(all, hidden, { ...opts, spotlight: false });
  expect(items(p, "continue")).toEqual(["harbor", "tide"]);
});

test("with nothing in progress the spotlight is a new episode, then the newest unwatched title", () => {
  expect(programme(all, watch(), opts).spotlight).toMatchObject({ reason: "new", t: { imdbId: "quiet" } });
  const noNew = all.filter((t) => t !== quiet);
  const p = programme(noNew, watch(), opts);
  expect(p.spotlight).toMatchObject({ reason: "fresh", t: { imdbId: "vellmar" } });
  expect(rowOf(p, "continue")).toBeUndefined();
});

test("Getting ready lists what downloads, stalled last, and is gone when nothing does", () => {
  const p = programme(all, w, opts);
  expect(items(p, "ready")).toEqual(["tide", "orbital"]);
  expect(rowOf(programme([harbor, vellmar], w, opts), "ready")).toBeUndefined();
});

test("Top rated keeps titles on disk at IMDb 7.5 and up, best first, nothing still downloading", () => {
  expect(items(programme(all, w, opts), "top")).toEqual(["vellmar", "quiet"]);
});

test("generated rows are plain filters over the library", () => {
  const p = programme(all, w, opts);
  expect(items(p, "recent")).toEqual(["vellmar", "harbor", "quiet", "tide"]);
  expect(items(p, "short")).toEqual(["harbor"]);
  expect(items(p, "mystery")).toEqual(["vellmar", "tide", "orbital"]);
  expect(items(p, "series")).toEqual(["quiet", "tide"]);
  expect(items(p, "movie")).toEqual(["vellmar", "harbor", "orbital"]);
});

test("genres are counted across the library, most common first, each linking to its shelf", () => {
  const g = programme(all, w, opts).sections.find((s) => s.kind === "genres");
  expect(g?.kind === "genres" && g.genres.slice(0, 2)).toEqual([
    { name: "Drama", count: 3, href: "/library?genre=Drama" },
    { name: "Mystery", count: 2, href: "/library?genre=Mystery" },
  ]);
});

test("a saved shelf is a row of what its filter shows now, and an empty one is left out", () => {
  const shelves = [
    { name: "Mysteries", path: "/movies?genre=Mystery" },
    { name: "Nothing", path: "/series?genre=Western" },
  ];
  const p = programme(all, w, { ...opts, shelves });
  const shelf = rowOf(p, "shelf:/movies?genre=Mystery");
  expect(shelf).toMatchObject({ title: "Mysteries", more: "/movies?genre=Mystery" });
  expect(shelf?.kind === "row" && ids(shelf.items)).toEqual(["vellmar"]);
  expect(rowOf(p, "shelf:/series?genre=Western")).toBeUndefined();
});

test("rows run in programme order", () => {
  const shelves = [{ name: "Mine", path: "/library" }];
  const p = programme(all, w, { ...opts, shelves });
  expect(p.sections.map((s) => (s.kind === "row" ? s.id : s.kind))).toEqual([
    "continue",
    "ready",
    "recent",
    "shelf:/library",
    "top",
    "genres",
    "short",
    "mystery",
    "series",
    "movie",
  ]);
});

test("the spotlight's line names the episode in words, with its title when it is known", () => {
  const mid = (duration?: number) =>
    watch({
      next: { tide: "S01E04" },
      rows: [{ imdbId: "tide", key: "S01E04", position: 30, duration, watched: false }] as WatchState["rows"],
    });
  const line = (t: Title, reason: "new" | "resume" | "fresh", o = watch(), name?: string) =>
    why({ t, reason }, o, name, NOW);
  expect(line(tide, "resume", w, "The Long Way Down")).toBe("Next up: season 1, episode 4, The Long Way Down.");
  expect(line(tide, "resume", w)).toBe("Next up: season 1, episode 4.");
  expect(line(tide, "resume", mid(60), "Who Goes There?")).toBe(
    "You stopped 50% of the way into season 1, episode 4, Who Goes There?",
  );
  expect(line(tide, "resume", mid())).toBe("You stopped partway into season 1, episode 4.");
  expect(line(quiet, "new", watch(), "Static")).toBe(
    "A new episode came out 2d ago. Next up: season 1, episode 1, Static.",
  );
  expect(line(quiet, "fresh")).toBe("Added 30d ago, not watched yet. First up: season 1, episode 1.");
  expect(line(harbor, "fresh")).toBe("Added 3d ago, not watched yet.");
  expect(line(harbor, "resume")).toBe("You stopped partway in.");
});
