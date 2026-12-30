/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields seasonDeletion reads */
import { expect, test } from "bun:test";
import type { DownloadRow, Follow, ItemDetail } from "@skoop/contract";
import { seasonDeletion, specialsLast } from "./Seasons";

type Season = ItemDetail["seasons"][number];
const season = (n: number, aired: (string | undefined)[]) =>
  ({ season: n, episodes: aired.map((a, i) => ({ key: `S0${n}E0${i + 1}`, aired: a })) }) as Season;
const download = (episodeKey: string | null, state: DownloadRow["state"] = "downloading") =>
  ({ episodeKey, state }) as DownloadRow;
const follow = (scope: string, o: Partial<Follow> = {}) => ({ scope, since: null, state: "active", ...o }) as Follow;

test("the specials come after every season", () => {
  const of = [0, 1, 2].map((n) => season(n, []));
  expect(specialsLast(of).map((s) => s.season)).toEqual([1, 2, 0]);
});

const S1 = season(1, ["2021-01-01", "2021-01-08", undefined]);

test("deleting a season cancels its pack and its episodes, seeding or not, and nothing else", () => {
  const downloads = [
    download("S01"),
    download("S01E04", "imported"),
    download("S02E01"),
    download("S01E02", "done"),
    download(null),
  ];
  expect(seasonDeletion(S1, downloads, []).cancelled).toEqual(["Season 1", "S1 E4"]);
});

test("a whole-show download keeps going and is counted", () => {
  expect(seasonDeletion(S1, [download(null), download(null, "failed")], []).wholeShow).toBe(1);
  expect(seasonDeletion(S1, [download("S01")], []).wholeShow).toBe(0);
});

test("auto-download skips the season when an unfinished follow would bring it back", () => {
  const skips = (...follows: Follow[]) => seasonDeletion(S1, [], follows).skips;
  expect(skips(follow("all"))).toBe(true);
  expect(skips(follow("from:S01"))).toBe(true);
  expect(skips(follow("from:S02"))).toBe(false);
  expect(skips(follow("S01"))).toBe(true);
  expect(skips(follow("S01E03"))).toBe(true);
  expect(skips(follow("S02"))).toBe(false);
  expect(skips(follow("new", { since: "2021-01-05" }))).toBe(true);
  expect(skips(follow("new", { since: "2024-01-01" }))).toBe(true);
  expect(seasonDeletion(season(1, ["2021-01-01"]), [], [follow("new", { since: "2024-01-01" })]).skips).toBe(false);
  expect(skips(follow("all", { state: "paused" }))).toBe(true);
  expect(skips(follow("all", { state: "done" }))).toBe(false);
});
