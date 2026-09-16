/* oxlint-disable typescript/consistent-type-assertions -- fixtures carry only the fields merge reads */
import { expect, test } from "bun:test";
import type { JobRow, LibraryRow, Snapshot } from "@skoop/api";
import { merge } from "./model";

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
