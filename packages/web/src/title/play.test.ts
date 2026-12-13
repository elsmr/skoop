import { expect, test } from "bun:test";
import { playNow } from "./play";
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

test("play now opens a series' first aired episode not on disk and asks for its whole season", () => {
  const d = series([[ep(0, 1)], [ep(1, 1, { owned: true }), ep(1, 2)], [ep(2, 1)]]);
  expect(playNow(d)).toEqual({ request: { imdbId: "tt0000011", stream: true, seasons: [1] }, key: "S01E02" });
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
