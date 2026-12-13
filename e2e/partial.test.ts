import { afterAll, beforeAll, expect, test } from "bun:test";
import { daemon, fakes, home, removeTempDirs, seeder, SHOW, skoop, until } from "./harness";

const fake = fakes();
const seed = await seeder();
const h = await home(fake.url);
const d = await daemon(h);

beforeAll(async () => {
  expect(d.up).toBe(true);
  await d.claim("owner", "correct horse");
  await d.asUser("owner", "correct horse");
});
afterAll(async () => {
  await d.stop();
  await seed.stop();
  await fake.stop();
  removeTempDirs();
});

const media = (path: string) =>
  fetch(`${d.url}/media/${SHOW.imdb_id}/${path}`, { headers: { authorization: `Bearer ${d.bearer()}` } });

test("an episode a season pack has finished plays while the rest of the pack is still downloading", async () => {
  fake.air();
  const episode = (n: number) => `Quiet.Signal.S01E0${n}.1080p.WEB-DL.x264-GRP`;
  fake.releases.push(
    await seed.seedPack("Quiet.Signal.S01.1080p.WEB-DL.x264-GRP", [1, 2, 3, 4].map(episode), (i) => i < 2),
  );
  const r = await skoop(h, "download", SHOW.imdb_id, "--season", "1", "--yes", "--json");
  expect(r.code).toBe(0);
  const [pack] = r.json<{ id: number; episodeKey: string | null }[]>();
  expect(pack?.episodeKey).toBe("S01");

  const file = await until(async () => {
    const res = await media("S01E01/file");
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined;
  });
  expect(file).toEqual(seed.sample);
  const playlist = await until(async () => {
    const res = await media("S01E02/hls/index.m3u8?s=a");
    return res.ok ? res.text() : undefined;
  });
  expect(playlist).toStartWith("#EXTM3U");
  type File = { key: string; downloading?: { downloaded: number; ready: boolean } };
  const third = (await d.api<File[]>(`/api/items/${SHOW.imdb_id}/files`)).find((f) => f.key === "S01E03");
  expect(third?.downloading).toEqual({ downloaded: 0, ready: false });
  expect((await media("S01E03/hls/index.m3u8?s=a")).status).toBe(404);

  // A finished episode is served while still in the torrent, so being able
  // to read it says nothing about its placement: wait for that.
  type Status = { downloads: { id: number; state: string; paths: string[] }[] };
  const row = await until(async () => {
    const j = (await d.api<Status>("/api/status")).downloads.find((x) => x.id === pack?.id);
    return j && j.paths.length === 2 ? j : undefined;
  });
  expect(row).toMatchObject({
    state: "downloading",
    paths: [expect.stringContaining("Quiet Signal S01E01"), expect.stringContaining("Quiet Signal S01E02")],
  });
});
