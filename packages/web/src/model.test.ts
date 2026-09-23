/* oxlint-disable typescript/consistent-type-assertions -- fixtures carry only the fields merge reads */
import { expect, test } from "bun:test";
import type { DownloadRow, LibraryRow, Snapshot, WatchState } from "@skoop/api";
import { continueWatching, type Hidden, hidden, left, merge, NONE_HIDDEN, type Title } from "./model";

const row = { imdbId: "tt1", kind: "movie", folder: "A [imdbid-tt1]", addedAt: "2024-01-01" } as LibraryRow;
const row2 = { ...row, imdbId: "tt2", folder: "B [imdbid-tt2]" } as LibraryRow;
const download = (progress: number): DownloadRow =>
  ({ id: 1, imdbId: "tt2", state: "downloading", episodeKey: null, torrent: { progress } }) as unknown as DownloadRow;
const snap = (j: DownloadRow): Snapshot => ({ downloads: [j], follows: [] }) as unknown as Snapshot;
const none = NONE_HIDDEN;

test("merge keeps a title's identity when nothing it shows changed", () => {
  const lib = [row, row2];
  const a = merge(lib, snap(download(0.1)), none);
  const b = merge(lib, snap(download(0.2)), none, a);
  expect(b[0]).toBe(a[0]);
  expect(b[1]).not.toBe(a[1]);
  const c = merge(lib, snap(download(0.2)), none, b);
  expect(c[1]).toBe(b[1]);
});

test("dismissing a failure changes only that title", () => {
  const failed = { ...download(0), state: "failed", updatedAt: new Date().toISOString() } as DownloadRow;
  const a = merge([row, row2], snap(failed), none);
  expect(a[1]?.downloads).toHaveLength(1);
  const b = merge([row, row2], snap(failed), { ...none, downloads: new Set([1]) }, a);
  expect(b[0]).toBe(a[0]);
  expect(b[1]?.downloads).toHaveLength(0);
});

test("clearing hides what had settled by then, by id or by time", () => {
  const h: Hidden = { downloads: new Set([7]), runs: new Set(), before: Date.parse("2024-01-02T00:00:00Z") };
  expect(hidden({ id: 7, updatedAt: "2024-01-03T00:00:00Z" }, h.downloads, h)).toBe(true);
  expect(hidden({ id: 1, updatedAt: "2024-01-02T00:00:00Z" }, h.downloads, h)).toBe(true);
  expect(hidden({ id: 1, updatedAt: "2024-01-02T00:00:01Z" }, h.downloads, h)).toBe(false);
});

test("continue watching: partway movies and shows with a next episode, most recent first", () => {
  const t = (imdbId: string, kind: "movie" | "series") =>
    ({ imdbId, kind, onDisk: true, episodes: { firstOwned: "S01E01" } }) as unknown as Title;
  const watch: WatchState = {
    rows: [
      { imdbId: "m1", key: "movie", position: 600, duration: 6000, watched: false, updatedAt: "2024-01-02" },
      { imdbId: "m2", key: "movie", position: 0, duration: 6000, watched: true, updatedAt: "2024-01-09" },
      { imdbId: "s1", key: "S01E01", position: 0, duration: null, watched: true, updatedAt: "2024-01-05" },
    ],
    next: { s1: "S01E02" },
    hidden: {},
  };
  const titles = [t("m1", "movie"), t("m2", "movie"), t("s1", "series"), t("s2", "series")];
  expect(continueWatching(titles, watch).map((x) => x.imdbId)).toEqual(["s1", "m1"]);
  expect(continueWatching(titles, undefined)).toEqual([]);
  // Hidden until touched after the hide.
  const hid = (s1: string) => continueWatching(titles, { ...watch, hidden: { s1 } }).map((x) => x.imdbId);
  expect(hid("2024-01-05")).toEqual(["m1"]);
  expect(hid("2024-01-04")).toEqual(["s1", "m1"]);
});

test("left: seconds, minutes, then hours and minutes", () => {
  expect(left(40)).toBe("40s");
  expect(left(89)).toBe("89s");
  expect(left(90)).toBe("2m");
  expect(left(12 * 60)).toBe("12m");
  expect(left(2.3 * 3600)).toBe("2h 18m");
  expect(left(7200)).toBe("2h");
});
