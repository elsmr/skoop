import { expect, test } from "bun:test";
import type { DownloadRow, EpisodeView, ItemDetail } from "@skoop/contract";
import { diskMoments, liveSeasons } from "./live";

const ID = "tt0000013" as const;
const ep = (n: number, o: Partial<EpisodeView> = {}): EpisodeView => ({
  season: 1,
  episode: n,
  key: `S01E0${n}`,
  owned: false,
  active: false,
  ...o,
});
const S1: ItemDetail["seasons"] = [{ season: 1, episodes: [ep(1, { owned: true }), ep(2), ep(3)] }];
const file = (key: string | undefined, bytes: number, doneBytes: number) => ({ key, bytes, doneBytes });
const pack = (
  files: ReturnType<typeof file>[],
  o: { state?: DownloadRow["state"]; episodeKey?: string | null; id?: number; imdbId?: `tt${string}` } = {},
) => ({
  id: o.id ?? 1,
  imdbId: o.imdbId ?? ID,
  episodeKey: o.episodeKey === undefined ? "S01" : o.episodeKey,
  state: o.state ?? "downloading",
  torrent: { files },
});

test("each episode's progress is its file's share on disk in the title's running download", () => {
  const [s] = liveSeasons(S1, [pack([file("S01E01", 100, 100), file("S01E02", 200, 50), file("S01E03", 0, 0)])], ID);
  expect(s?.episodes.map((e) => [e.key, e.active, e.progress])).toEqual([
    ["S01E01", true, 1],
    ["S01E02", true, 0.25],
    ["S01E03", true, undefined],
  ]);
});

test("a download brings the episodes its key covers, and only of this title", () => {
  const episodes = (j: ReturnType<typeof pack>) => liveSeasons(S1, [j], ID)[0]?.episodes.map((e) => e.active);
  expect(episodes(pack([], { episodeKey: "S01E02" }))).toEqual([false, true, false]);
  expect(episodes(pack([], { episodeKey: null }))).toEqual([true, true, true]);
  expect(episodes(pack([], { episodeKey: "S02" }))).toEqual([false, false, false]);
  expect(episodes(pack([], { imdbId: "tt0000001" }))).toEqual([false, false, false]);
});

test("a finished download no longer brings anything; an imported one still does, without progress", () => {
  const done = liveSeasons(S1, [pack([file("S01E02", 10, 10)], { state: "done" })], ID)[0]?.episodes[1];
  expect(done).toMatchObject({ active: false, progress: undefined });
  const imported = liveSeasons(S1, [pack([file("S01E02", 10, 10)], { state: "imported" })], ID)[0]?.episodes[1];
  expect(imported).toMatchObject({ active: true, progress: undefined });
});

test("without a snapshot the fetched episodes stand", () => {
  expect(liveSeasons(S1, undefined, ID)).toBe(S1);
});

type Indexing = { imdbId: string; episodeKey: string | null; name: string; state: "pending" | "failed" };
const snap = (downloads: ReturnType<typeof pack>[], indexing: Indexing[] = []) => ({ downloads, indexing });
const ready = (key: string, isReady = true) => ({ key, downloading: { downloaded: 1, ready: isReady } });

test("disk moments wait for both the snapshot and the files", () => {
  expect(diskMoments(undefined, [], ID)).toBeUndefined();
  expect(diskMoments(snap([]), undefined, ID)).toBeUndefined();
});

test("bytes arriving are not a disk moment; a file finishing, a state change or indexing are", () => {
  const at = (done: number, o: Parameters<typeof pack>[1] = {}, indexing: Indexing[] = []) =>
    diskMoments(snap([pack([file("S01E01", 100, 100), file("S01E02", 100, done)], o)], indexing), [], ID);
  expect(at(10)).toBe(at(90));
  expect(at(100)).not.toBe(at(90));
  expect(at(10, { state: "imported" })).not.toBe(at(10));
  const indexing = [{ imdbId: ID, episodeKey: "S01E02", name: "S01E02.mkv", state: "pending" as const }];
  expect(at(10, {}, indexing)).not.toBe(at(10));
  expect(at(10, {}, [{ imdbId: "tt0000001", episodeKey: "S01E02", name: "S01E02.mkv", state: "pending" }])).toBe(
    at(10),
  );
});

test("a listed file turning playable or complete is a disk moment", () => {
  const at = (...files: { key: string; downloading?: { downloaded: number; ready: boolean } }[]) =>
    diskMoments(snap([]), files, ID);
  expect(at(ready("S01E02", false))).not.toBe(at(ready("S01E02")));
  expect(at(ready("S01E02"))).not.toBe(at({ key: "S01E02" }));
  expect(at(ready("S01E02"), { key: "S01E01" })).toBe(at({ key: "S01E01" }, ready("S01E02")));
});
