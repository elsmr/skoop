import { expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Episode, ImdbId, MediaItem } from "@skoop/contract";
import { openDb, upsertItem } from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import { okAsync } from "@skoop/std/result";
import { probeCache, scanner } from "./scan";

const imdbId: ImdbId = "tt0000002";
const show: MediaItem = { imdbId, kind: "series", title: "Quiet Signal", year: 2020, ids: {} };

// What a scan counts for a show with these files, given the episodes the metadata knows.
const scanOf = async (keys: string[], episodes: Episode[]) => {
  const root = await mkdtemp(join(tmpdir(), "skoop-scan-"));
  const folder = join(root, `Quiet Signal (2020) [imdbid-${imdbId}]`);
  await mkdir(folder);
  await Promise.all(keys.map((k) => Bun.write(join(folder, `Quiet Signal ${k}.mkv`), "x")));
  const db = unwrap(openDb(":memory:"));
  unwrap(upsertItem(db, show));
  const probes = probeCache(
    {
      streams: () => okAsync(undefined),
      subtitleTracks: () => okAsync(undefined),
      keyframes: () => okAsync(undefined),
      keyframesFromCues: () => okAsync(undefined),
    },
    undefined,
  );
  const pl = { lib: { movies: [], series: [root] }, meta: { episodes: () => okAsync(episodes) } };
  const scan = scanner(pl, db, probes, () => {});
  await scan.run();
  probes.close();
  return scan.get(imdbId).episodes;
};

test("the first episode on disk is read from the files, metadata or not, and a special only when there is nothing else", async () => {
  expect(await scanOf(["S00E01", "S02E01", "S01E02"], [])).toMatchObject({ owned: 0, firstOwned: "S01E02" });
  const pilot: Episode = { season: 1, episode: 1, title: "Pilot", aired: "2020-01-01" };
  expect(await scanOf(["S03E01"], [pilot])).toMatchObject({ aired: 1, owned: 0, firstOwned: "S03E01" });
  expect(await scanOf(["S00E02", "S00E01"], [])).toMatchObject({ firstOwned: "S00E01" });
});
