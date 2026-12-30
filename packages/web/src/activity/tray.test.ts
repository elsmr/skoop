/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields the tray reads */
import { expect, test } from "bun:test";
import type { DownloadRow, MediaFile, Snapshot } from "@skoop/contract";
import { NONE_HIDDEN } from "./dismissed";
import { gettingReady, inFlightWords, playTarget, ready, readyWords } from "./tray";

const NOW = Date.parse("2024-06-01T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const file = (key: string, done: boolean) => ({ name: `${key}.mkv`, bytes: 100, doneBytes: done ? 100 : 0, key });
const job = (o: Partial<DownloadRow> & { id: number; imdbId: string }, t?: Record<string, unknown>): DownloadRow =>
  ({
    state: "downloading",
    episodeKey: null,
    progressAt: ago(5_000),
    createdAt: ago(3_600_000),
    updatedAt: ago(5_000),
    quality: { hdr: "sdr" },
    item: { imdbId: o.imdbId, kind: o.episodeKey ? "series" : "movie", title: o.imdbId },
    torrent: t && { progress: 0, files: [], ...t },
    ...o,
  }) as DownloadRow;
const snap = (...downloads: DownloadRow[]) => ({ downloads, follows: [], indexing: [] }) as unknown as Snapshot;

const pack = job(
  { id: 2, imdbId: "tttide", episodeKey: "S01" },
  {
    progress: 0.58,
    rateDown: 1e6,
    sizeBytes: 6e8,
    files: [file("S01E01", true), file("S01E02", true), file("S01E03", true), file("S01E04", false)],
  },
);
const stalled = job({ id: 1, imdbId: "ttorbital", progressAt: null }, { progress: 0, rateDown: 0, sizeBytes: 1e9 });

test("a season pack says how many episodes are ready and which plays now", () => {
  const [t] = gettingReady(snap(pack), NONE_HIDDEN);
  expect(t && inFlightWords(t, "S1:E4", NOW).text).toBe("3 of 4 episodes ready · S1:E4 plays now · about 4m left");
});

test("a download nobody shares is waiting, not downloading", () => {
  const [t] = gettingReady(snap(stalled), NONE_HIDDEN);
  expect(t && inFlightWords(t, undefined, NOW)).toMatchObject({
    text: "Waiting for peers · nobody is sharing it",
    waiting: true,
  });
});

test("episodes of one show downloading separately are one row", () => {
  const e5 = job({ id: 3, imdbId: "tttide", episodeKey: "S01E05" }, { progress: 0.1 });
  expect(gettingReady(snap(pack, e5, stalled), NONE_HIDDEN).map((t) => [t.imdbId, t.downloads.length])).toEqual([
    ["tttide", 2],
    ["ttorbital", 1],
  ]);
});

test("a title still downloading is not also listed as ready", () => {
  const done = job({ id: 4, imdbId: "tttide", episodeKey: "S00E01", state: "done" });
  const harbor = job({ id: 5, imdbId: "ttharbor", state: "done" });
  const removed = job({ id: 6, imdbId: "ttgone", state: "failed", reason: "removed" });
  expect(ready(snap(pack, done, harbor, removed), NONE_HIDDEN).map((r) => r.imdbId)).toEqual(["ttharbor"]);
});

test("settled downloads read as ready, sharing back, or why they failed", () => {
  const eps = [1, 2, 3].map((n) => job({ id: n, imdbId: "ttlm", episodeKey: `S01E0${n}`, state: "done" }));
  const seeding = job({ id: 9, imdbId: "tthl", state: "imported" });
  const failed = job({ id: 10, imdbId: "ttx", state: "failed", reason: "no release found" });
  expect(ready(snap(...eps, seeding, failed), NONE_HIDDEN).map(readyWords)).toEqual([
    "3 episodes ready to watch",
    "Ready to watch · sharing it back",
    "Couldn't download · no release found",
  ]);
});

const media = (key: string, downloading?: { ready: boolean }) =>
  ({ key, downloading: downloading && { downloaded: 1, ...downloading } }) as MediaFile;

test("Play prefers the file arriving that already plays, then where the user left off", () => {
  const files = [media("S01E02"), media("S01E01"), media("S01E04", { ready: true }), media("S01E05", { ready: false })];
  expect(playTarget(files)).toEqual({ key: "S01E04", arriving: true });
  expect(playTarget(files.slice(0, 2), "S01E02")).toEqual({ key: "S01E02", arriving: false });
  expect(playTarget([media("S01E05", { ready: false })])).toBeUndefined();
  expect(playTarget([media("S00E01"), media("S01E02")])).toEqual({ key: "S01E02", arriving: false });
});
