import { expect, test } from "bun:test";
import type { Episode, ImdbId, MediaItem } from "@skoop/contract";

const tt = (id: ImdbId) => id;
import { planWants, streamWants, wantMinutes } from "./wants";

const show: MediaItem = { imdbId: tt("tt1"), kind: "series", title: "Quiet Signal", ids: {} };
const movie: MediaItem = { imdbId: tt("tt2"), kind: "movie", title: "Harbor Lights", ids: {} };
const today = Temporal.PlainDate.from("2026-09-13");

const season = (s: number, n: number, firstAired: string): Episode[] =>
  Array.from({ length: n }, (_, i) => ({
    season: s,
    episode: i + 1,
    aired: Temporal.PlainDate.from(firstAired).add({ days: i }).toString(),
  }));

const episodes = [...season(1, 3, "2024-01-01"), ...season(2, 4, "2026-09-12")]; // S02E01-02 aired, E03-04 not yet

const shape = (p: ReturnType<typeof planWants>) => ({
  wants: p.wants.map((w) => [w.season, w.episode]),
  notes: p.notes,
});

test("season with nothing on disk and fully aired becomes a pack", () => {
  expect(
    shape(planWants({ item: show, episodes, have: new Set(), active: [], seasons: [1], replace: false, today })),
  ).toEqual({ wants: [[1, undefined]], notes: ["S01: none on disk, fetching the season (3 episodes)"] });
});

test("gaps become single episodes; unaired are ignored and reported", () => {
  const have = new Set(["S01E01", "S01E02", "S01E03", "S02E01"]);
  expect(shape(planWants({ item: show, episodes, have, active: [], replace: false, today }))).toEqual({
    wants: [[2, 2]],
    notes: ["S01: complete (3/3)", "S02: have 1/2, fetching E02, 2 not yet aired"],
  });
});

test("an airing season with nothing on disk is fetched as singles, not a pack", () => {
  expect(
    shape(planWants({ item: show, episodes, have: new Set(), active: [], seasons: [2], replace: false, today })),
  ).toEqual({
    wants: [
      [2, 1],
      [2, 2],
    ],
    notes: ["S02: have 0/2, fetching E01 E02, 2 not yet aired"],
  });
});

test("in-flight downloads cover episodes: a season pack download blocks singles, an episode download blocks itself", () => {
  const p = planWants({
    item: show,
    episodes,
    have: new Set(),
    active: ["S01"],
    seasons: [1, 2],
    replace: false,
    today,
  });
  expect(shape(p).wants).toEqual([
    [2, 1],
    [2, 2],
  ]);
  const e = planWants({
    item: show,
    episodes,
    have: new Set(),
    active: ["S02E01"],
    seasons: [2],
    replace: false,
    today,
  });
  expect(shape(e).wants).toEqual([[2, 2]]);
});

test("a season pack still downloading covers the episodes it has not placed yet, though some are on disk", () => {
  const p = planWants({
    item: show,
    episodes,
    have: new Set(["S01E01"]),
    active: ["S01"],
    seasons: [1],
    replace: false,
    today,
  });
  expect(shape(p).wants).toEqual([]);
});

test("explicit episode: on disk or downloading is a note, otherwise one want", () => {
  const args = { item: show, episodes, active: [], seasons: [1], episode: 2, replace: false, today };
  expect(shape(planWants({ ...args, have: new Set(["S01E02"]) }))).toEqual({
    wants: [],
    notes: ["S01E02 already in library"],
  });
  expect(shape(planWants({ ...args, have: new Set(), active: ["S01E02"] }))).toEqual({
    wants: [],
    notes: ["S01E02 already downloading"],
  });
  expect(shape(planWants({ ...args, have: new Set() })).wants).toEqual([[1, 2]]);
});

test("--force ignores disk and downloads", () => {
  const p = planWants({
    item: show,
    episodes,
    have: new Set(["S01E01"]),
    active: ["S01"],
    seasons: [1],
    replace: true,
    today,
  });
  expect(shape(p).wants).toEqual([[1, undefined]]);
});

test("movie: present or in flight is a note", () => {
  expect(
    planWants({ item: movie, episodes: [], have: new Set(["movie"]), active: [], replace: false, today }).notes,
  ).toEqual(["already in library"]);
  expect(
    planWants({ item: movie, episodes: [], have: new Set(), active: [null], replace: false, today }).notes,
  ).toEqual(["already downloading"]);
  expect(planWants({ item: movie, episodes: [], have: new Set(), active: [], replace: false, today }).wants).toEqual([
    { item: movie },
  ]);
});

test("minutes: episode runtime, then show nominal, then fallback; packs sum the season", () => {
  const eps: Episode[] = [
    { season: 1, episode: 1, runtimeMin: 73 },
    { season: 1, episode: 2 },
    { season: 2, episode: 1, runtimeMin: 60 },
  ];
  const nominal = { ...show, runtimeMin: 66 };
  expect(wantMinutes({ item: nominal, season: 1, episode: 1 }, eps)).toBe(73);
  expect(wantMinutes({ item: nominal, season: 1, episode: 2 }, eps)).toBe(66);
  expect(wantMinutes({ item: nominal, season: 1 }, eps)).toBe(139);
  expect(wantMinutes({ item: show, season: 1, episode: 2 }, eps)).toBe(45);
  expect(wantMinutes({ item: nominal, season: 3 }, eps)).toBe(66);
  expect(wantMinutes({ item: movie }, [])).toBe(110);
  expect(wantMinutes({ item: { ...movie, runtimeMin: 95 } }, [])).toBe(95);
});

test("a stream plays one episode: its season as a pack when the planner would fetch it so, else that episode alone", () => {
  const args = { item: show, episodes, have: new Set<string>(), active: [], replace: false, today };
  expect(shape(streamWants({ ...args, seasons: [1], episode: 2 })).wants).toEqual([[1, undefined]]);
  expect(shape(streamWants({ ...args, have: new Set(["S01E01"]), seasons: [1], episode: 2 })).wants).toEqual([[1, 2]]);
  expect(shape(streamWants({ ...args, seasons: [2], episode: 1 })).wants).toEqual([[2, 1]]);
  expect(shape(streamWants({ ...args, replace: true, seasons: [1], episode: 2 })).wants).toEqual([[1, 2]]);
  expect(shape(streamWants({ ...args, active: ["S01E02"], seasons: [1], episode: 2 }))).toEqual({
    wants: [],
    notes: ["S01E02 already downloading"],
  });
});
