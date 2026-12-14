import { afterAll, beforeAll, expect, test } from "bun:test";
import { daemon, fakes, home, MOVIE, removeTempDirs, seeder, SHOW, skoop, until } from "./harness";

const fake = fakes();
const seed = await seeder();
// Two minutes of video (~6 MB) at 60 kB/s: still arriving long after it can play.
const trickle = await seeder({ seconds: 120, uploadBps: 60_000 });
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
  await trickle.stop();
  await fake.stop();
  removeTempDirs();
});

const media = (path: string, imdbId = SHOW.imdb_id) =>
  fetch(`${d.url}/media/${imdbId}/${path}`, { headers: { authorization: `Bearer ${d.bearer()}` } });
type File = { key: string; downloading?: { downloaded: number; ready: boolean } };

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

test("Play now: a movie asked for as a stream goes ready while it downloads and plays from a growing EVENT playlist", async () => {
  fake.releases.push(await trickle.seed("Harbor.Lights.2017.1080p.WEB-DL.x264-GRP"));
  const asked = await d.api<{ downloads: { client: string }[] }>("/api/downloads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ imdbId: MOVIE.imdb_id, stream: true }),
  });
  expect(asked.downloads).toEqual([expect.objectContaining({ client: "builtin" })]);

  const ready = await until(async () => {
    const files = await d.api<File[]>(`/api/items/${MOVIE.imdb_id}/files`);
    return files.find((f) => f.key === "movie" && f.downloading?.ready);
  }, 60_000);
  expect(ready?.downloading?.downloaded).toBeLessThan(trickle.sample.length);
  const playlist = await (await media("movie/hls/index.m3u8?s=a", MOVIE.imdb_id)).text();
  expect(playlist).toContain("#EXT-X-PLAYLIST-TYPE:EVENT");
  expect(playlist).not.toContain("#EXT-X-ENDLIST");
  const segment = await media("movie/hls/0.m4s?s=a", MOVIE.imdb_id);
  expect(segment.status).toBe(200);
  expect(new TextDecoder("latin1").decode(await segment.bytes()).slice(4, 8)).toBe("moof");
}, 90_000);
