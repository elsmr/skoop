/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields merge reads */
import { expect, test } from "bun:test";
import type { DownloadRow, LibraryRow, Snapshot } from "@skoop/contract";
import { NONE_HIDDEN } from "../activity/dismissed";
import { merge } from "./model";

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
