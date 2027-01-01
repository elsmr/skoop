/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields merge reads */
import { afterEach, expect, test } from "bun:test";
import type { DownloadRow, LibraryRow, MediaSummary, Snapshot } from "@skoop/contract";
import { NONE_HIDDEN } from "../activity/dismissed";
import { cardStatus, merge, playable, playKey, type Title } from "./model";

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

const NOW = Date.parse("2024-06-01T12:00:00Z");
const file = (key: string, done: boolean) => ({ path: `${key}.mkv`, bytes: 100, doneBytes: done ? 100 : 0, key });
const active = (o: {
  episodeKey?: string | null;
  progress?: number;
  rateDown?: number;
  sizeBytes?: number;
  paused?: boolean;
  queued?: boolean;
  driveGone?: boolean;
  progressAt?: string;
  files?: ReturnType<typeof file>[];
}): DownloadRow =>
  ({
    id: 1,
    imdbId: "tt1",
    state: "downloading",
    episodeKey: o.episodeKey ?? null,
    progressAt: o.progressAt ?? new Date(NOW - 5_000).toISOString(),
    createdAt: new Date(NOW - 3_600_000).toISOString(),
    quality: { resolution: "1080p", source: "web", hdr: "sdr" },
    torrent: {
      progress: o.progress ?? 0,
      rateDown: o.rateDown,
      sizeBytes: o.sizeBytes,
      paused: o.paused,
      queued: o.queued,
      driveGone: o.driveGone,
      files: o.files ?? [],
    },
  }) as unknown as DownloadRow;
const titleWith = (...downloads: DownloadRow[]) => ({ downloads, indexing: [] }) as unknown as Title;

test("a movie's status names its quality, with percent, rate and time left", () => {
  expect(cardStatus(titleWith(active({ progress: 0.25, rateDown: 1e6, sizeBytes: 4e6 })), NOW)).toEqual({
    kind: "download",
    what: "1080p WEB",
    ratio: 0.25,
    rate: 1e6,
    left: 3,
    hold: undefined,
  });
});

test("a season pack's status counts the episodes that are ready", () => {
  const files = [file("S01E01", true), file("S01E02", true), file("S01E03", false)];
  expect(cardStatus(titleWith(active({ episodeKey: "S01", files, rateDown: 1 })), NOW)).toMatchObject({
    what: "Season 1 · 2 of 3 ready",
  });
  expect(cardStatus(titleWith(active({ episodeKey: "S01", rateDown: 1 })), NOW)).toMatchObject({ what: "Season 1" });
});

test("several downloads add up by bytes; two are named, more are counted", () => {
  const a = active({ episodeKey: "S02E03", progress: 1, sizeBytes: 300 });
  const b = active({ episodeKey: "S01", progress: 0, sizeBytes: 100 });
  const two = cardStatus(titleWith(a, b), NOW);
  expect(two).toMatchObject({ what: "S1 + S2 E3" });
  expect(two?.ratio).toBe(0.75);
  expect(cardStatus(titleWith(a, b, active({ episodeKey: "S03" })), NOW)).toMatchObject({ what: "3 downloads" });
});

test("a download is stalled only once nothing has arrived for a while", () => {
  const quiet = (ms: number) => active({ rateDown: 0, progressAt: new Date(NOW - ms).toISOString() });
  expect(cardStatus(titleWith(quiet(10_000)), NOW)).toMatchObject({ hold: undefined });
  expect(cardStatus(titleWith(quiet(600_000)), NOW)).toMatchObject({ hold: "stalled" });
});

test("paused and waiting on metadata read as such, not as stalled", () => {
  const old = new Date(NOW - 600_000).toISOString();
  expect(cardStatus(titleWith(active({ paused: true, progressAt: old })), NOW)).toMatchObject({ hold: "paused" });
  expect(cardStatus(titleWith(active({ queued: true, progressAt: old })), NOW)).toMatchObject({ hold: "metadata" });
  expect(cardStatus(titleWith(active({ driveGone: true, progressAt: old })), NOW)).toMatchObject({ hold: "drive" });
});

const hevc = { files: 1, video: ["hevc"] } as MediaSummary;
const film = (media?: MediaSummary) => ({ imdbId: "tt1", kind: "movie", onDisk: true, media }) as Title;
afterEach(() => Reflect.deleteProperty(globalThis, "window"));

test("the desktop app plays any codec, whatever its webview decodes; a browser only its own", () => {
  expect(playable(hevc)).toBe(false);
  expect(playKey(film(hevc))).toBeUndefined();
  Object.assign(globalThis, { window: { __TAURI__: {}, skoopDesktop: { ipc: 1, version: "0.1.0" } } });
  expect(playable(hevc)).toBe(true);
  expect(playKey(film(hevc))).toBe("movie");
  expect(playable(undefined)).toBe(false);
});

test("a title on disk the scan has not reached yet has Play, one not on disk does not", () => {
  expect(playKey(film())).toBe("movie");
  expect(playKey({ ...film(), onDisk: false })).toBeUndefined();
  expect(playKey(film({ ...hevc, files: 0, video: [] }))).toBeUndefined();
});
