/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields read here */
import { expect, test } from "bun:test";
import { playNow, playNowSource, playOptions } from "./play";
import type { EpisodeView, ItemDetail } from "@skoop/contract";

const ep = (season: number, episode: number, o: Partial<EpisodeView> = {}): EpisodeView => ({
  season,
  episode,
  key: `S0${season}E0${episode}`,
  aired: "2020-01-01",
  owned: false,
  active: false,
  ...o,
});
const series = (seasons: EpisodeView[][]): ItemDetail => ({
  item: { imdbId: "tt0000011", kind: "series", title: "Bramble Street", ids: {} },
  owned: false,
  seasons: seasons.map((episodes, i) => ({ season: episodes[0]?.season ?? i, episodes })),
  profiles: { options: [], default: "hd" },
});
const pick = { release: "abc", quality: "hd", force: false };

test("play now opens a series' first aired episode not on disk and asks for that episode", () => {
  const d = series([[ep(0, 1)], [ep(1, 1, { owned: true }), ep(1, 2)], [ep(2, 1)]]);
  expect(playNow(d)).toEqual({
    request: { imdbId: "tt0000011", stream: true, seasons: [1], episode: 2 },
    key: "S01E02",
  });
});

test("play now from the picker opens the picked season's first missing episode, or the picked episode", () => {
  const d = series([[ep(1, 1)], [ep(2, 1, { owned: true }), ep(2, 2, { aired: "2999-01-01" })]]);
  expect(playNow(d, { ...pick, season: 2 })).toMatchObject({
    request: { seasons: [2], release: "abc" },
    key: "S02E01",
  });
  expect(playNow(d, { ...pick, season: 2, episode: 2 })).toMatchObject({
    request: { seasons: [2], episode: 2 },
    key: "S02E02",
  });
});

test("play now plays from a download that brings its file while it arrives, says which other client has it, and is nothing otherwise", () => {
  const row = (episodeKey: string | null, client = "builtin", stream = true) => ({
    imdbId: "tt0000011",
    episodeKey,
    client,
    state: "downloading" as const,
    stream,
  });
  const none = { downloads: [] };
  expect(playNowSource({ downloads: [row("S01")] }, [], "tt0000011", "S01E02")).toMatchObject({
    client: "builtin",
    stream: true,
  });
  expect(playNowSource(none, [row("S01E02")], "tt0000011", "S01E02")).toMatchObject({ stream: true });
  expect(playNowSource(none, [row("S01E02", "transmission", false)], "tt0000011", "S01E02")).toMatchObject({
    client: "transmission",
    stream: false,
  });
  expect(playNowSource(none, [row("S01E01"), row("S02")], "tt0000011", "S01E02")).toBeUndefined();
  expect(playNowSource(none, [row(null)], "tt0000011", "movie")).toMatchObject({ stream: true });
  expect(playNowSource(none, [], "tt0000011", "S02E01")).toBeUndefined();
});

test("Skoop is named on the play button only beside another player", () => {
  const o = { links: [], devices: [], file: { imdbId: "tt0000001", key: "movie" }, partway: true, open: () => {} };
  const tv = { id: "tv", name: "Living room" } as Parameters<typeof playOptions>[0]["devices"][number];
  expect(playOptions(o).map((x) => x.label)).toEqual(["Resume"]);
  expect(playOptions({ ...o, devices: [tv] }).map((x) => x.label)).toEqual([
    "Resume on Skoop",
    "Resume on Living room",
  ]);
});
