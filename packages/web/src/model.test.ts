/* oxlint-disable typescript/consistent-type-assertions -- fixtures carry only the fields merge reads */
import { expect, test } from "bun:test";
import type { JobRow, LibraryRow, Snapshot, WatchState } from "@skoop/api";
import { continueWatching, merge, type Title } from "./model";

const row = { imdbId: "tt1", kind: "movie", folder: "A [imdbid-tt1]", addedAt: "2024-01-01" } as LibraryRow;
const row2 = { ...row, imdbId: "tt2", folder: "B [imdbid-tt2]" } as LibraryRow;
const job = (progress: number): JobRow =>
  ({ id: 1, imdbId: "tt2", state: "downloading", episodeKey: null, torrent: { progress } }) as unknown as JobRow;
const snap = (j: JobRow): Snapshot => ({ jobs: [j], follows: [] }) as unknown as Snapshot;
const none = new Set<number>();

test("merge keeps a title's identity when nothing it shows changed", () => {
  const lib = [row, row2];
  const a = merge(lib, snap(job(0.1)), none);
  const b = merge(lib, snap(job(0.2)), none, a);
  expect(b[0]).toBe(a[0]);
  expect(b[1]).not.toBe(a[1]);
  const c = merge(lib, snap(job(0.2)), none, b);
  expect(c[1]).toBe(b[1]);
});

test("dismissing a failure changes only that title", () => {
  const failed = { ...job(0), state: "failed", updatedAt: new Date().toISOString() } as JobRow;
  const a = merge([row, row2], snap(failed), none);
  expect(a[1]?.jobs).toHaveLength(1);
  const b = merge([row, row2], snap(failed), new Set([1]), a);
  expect(b[0]).toBe(a[0]);
  expect(b[1]?.jobs).toHaveLength(0);
});

test("continue watching: partway movies and shows with a next episode, most recent first", () => {
  const t = (imdbId: string, kind: "movie" | "show") =>
    ({ imdbId, kind, onDisk: true, episodes: { latestOwned: "S01E03" } }) as unknown as Title;
  const watch: WatchState = {
    rows: [
      { imdbId: "m1", key: "movie", position: 600, duration: 6000, watched: false, updatedAt: "2024-01-02" },
      { imdbId: "m2", key: "movie", position: 0, duration: 6000, watched: true, updatedAt: "2024-01-09" },
      { imdbId: "s1", key: "S01E01", position: 0, duration: null, watched: true, updatedAt: "2024-01-05" },
    ],
    next: { s1: "S01E02" },
    hidden: {},
  };
  const titles = [t("m1", "movie"), t("m2", "movie"), t("s1", "show"), t("s2", "show")];
  expect(continueWatching(titles, watch).map((x) => x.imdbId)).toEqual(["s1", "m1"]);
  expect(continueWatching(titles, undefined)).toEqual([]);
  // Hidden until touched after the hide.
  const hid = (s1: string) => continueWatching(titles, { ...watch, hidden: { s1 } }).map((x) => x.imdbId);
  expect(hid("2024-01-05")).toEqual(["m1"]);
  expect(hid("2024-01-04")).toEqual(["s1", "m1"]);
});
