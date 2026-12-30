import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Episode, ImdbId, MediaItem } from "@skoop/contract";
import { openDb, upsertItem } from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import { okAsync } from "@skoop/std/result";
import { probeCache, scanner } from "./scan";

const show = (imdbId: ImdbId): MediaItem => ({ imdbId, kind: "series", title: "Quiet Signal", year: 2020, ids: {} });
const QUIET: ImdbId = "tt0000002";
const OTHER: ImdbId = "tt0000003";
const THIRD: ImdbId = "tt0000004";

// A library of shows with these files, given the episodes the metadata knows;
// `asked` is whose episodes were counted.
const world = async (
  shows: Partial<Record<ImdbId, string[]>>,
  episodes: Episode[] = [],
  onAsked = (_: ImdbId) => {},
) => {
  const root = await mkdtemp(join(tmpdir(), "skoop-scan-"));
  const db = unwrap(openDb(":memory:"));
  const file = (id: ImdbId, key: string) =>
    join(root, `Quiet Signal (2020) [imdbid-${id}]`, "Season 01", `Quiet Signal ${key}.mkv`);
  for (const id of [QUIET, OTHER, THIRD].filter((x) => shows[x])) {
    unwrap(upsertItem(db, show(id)));
    for (const key of shows[id] ?? []) await Bun.write(file(id, key), "x");
  }
  const probes = probeCache(
    {
      streams: () => okAsync(undefined),
      subtitleTracks: () => okAsync(undefined),
      keyframes: () => okAsync(undefined),
      keyframesFromCues: () => okAsync(undefined),
    },
    undefined,
  );
  const asked: ImdbId[] = [];
  const reports = { n: 0 };
  const pl = {
    lib: { movies: [], series: [root] },
    meta: { episodes: (id: ImdbId) => (asked.push(id), onAsked(id), okAsync(episodes)) },
  };
  return { file, asked, reports, probes, scan: scanner(pl, db, probes, () => (reports.n += 1)) };
};

const scanOf = async (keys: string[], episodes: Episode[]) => {
  const w = await world({ [QUIET]: keys }, episodes);
  await w.scan.run();
  w.probes.close();
  return w.scan.get(QUIET).episodes;
};

test("the first episode on disk is read from the files, metadata or not, and a special only when there is nothing else", async () => {
  expect(await scanOf(["S00E01", "S02E01", "S01E02"], [])).toMatchObject({ owned: 0, firstOwned: "S01E02" });
  const pilot: Episode = { season: 1, episode: 1, title: "Pilot", aired: "2020-01-01" };
  expect(await scanOf(["S03E01"], [pilot])).toMatchObject({ aired: 1, owned: 0, firstOwned: "S03E01" });
  expect(await scanOf(["S00E02", "S00E01"], [])).toMatchObject({ firstOwned: "S00E01" });
});

test("a title that changed is scanned alone, and its episodes are not counted again when they are the same", async () => {
  const w = await world({ [QUIET]: ["S01E01"], [OTHER]: ["S01E01"] });
  await w.scan.run();
  expect(w.asked.toSorted()).toEqual([QUIET, OTHER]);
  await Bun.write(w.file(QUIET, "S01E02"), "x");
  await Bun.write(w.file(OTHER, "S01E02"), "x");
  await w.scan.title(QUIET);
  expect(w.scan.get(QUIET).media?.files).toBe(2);
  expect(w.scan.get(OTHER).media?.files).toBe(1);
  expect(w.asked.slice(2)).toEqual([QUIET]);

  await Bun.write(w.file(QUIET, "S01E02").replace(".mkv", ".en.srt"), "x");
  await w.scan.title(QUIET, false);
  expect(w.scan.get(QUIET).media?.subs).toBe("sidecar");
  expect(w.asked).toHaveLength(3);
  w.probes.close();
});

test("a title that changed goes before the rest of the library, and counts its episodes if any request asked for it", async () => {
  const late: { scan?: (id: ImdbId) => void } = {};
  const files = { [QUIET]: ["S01E01"], [OTHER]: ["S01E01"], [THIRD]: ["S01E01"] };
  // The first title counted changes while the pass still has the other two to go.
  const w = await world(files, [], (id) => {
    late.scan?.(id);
    late.scan = undefined;
  });
  late.scan = (id) => void w.scan.title(id);
  await w.scan.run();
  expect(w.asked).toHaveLength(4);
  expect(w.asked[1]).toBe(w.asked[0] ?? QUIET);

  const alone = await world({ [QUIET]: ["S01E01"] });
  await Promise.all([alone.scan.title(QUIET), alone.scan.title(QUIET, false)]);
  expect(alone.asked).toEqual([QUIET]);
  w.probes.close();
  alone.probes.close();
});

test("a scan while the metadata cannot be reached keeps the counts there were", async () => {
  const pilot: Episode = { season: 1, episode: 1, title: "Pilot", aired: "2020-01-01" };
  const known = [pilot];
  const w = await world({ [QUIET]: ["S01E01"] }, known);
  await w.scan.run();
  known.length = 0;
  await w.scan.title(QUIET);
  expect(w.scan.get(QUIET).episodes).toEqual({
    aired: 1,
    owned: 1,
    seasons: 1,
    latestAired: "2020-01-01",
    firstOwned: "S01E01",
  });
  w.probes.close();
});

test("scans one after another report at once, then once more for the rest", async () => {
  const w = await world({ [QUIET]: ["S01E01"] });
  for (let i = 0; i < 5; i++) await w.scan.title(QUIET, false);
  expect(w.reports.n).toBe(1);
  await Bun.sleep(1_100);
  expect(w.reports.n).toBe(2);
  w.probes.close();
});
