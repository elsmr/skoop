import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  boot,
  builtinEngine,
  cliSecret,
  ffprobe,
  images,
  insertDownload,
  keyframesPath,
  openDb,
  openSettings,
  signingKey,
  upsertItem,
} from "@skoop/core";
import { torrentFor, unwrap } from "@skoop/core/test";
import { api } from "./api";
import { ownerToken } from "./fixtures/login";

// A title still downloading in the builtin engine, played through the same
// routes as a library file. The seeder is a second engine over a folder that
// holds the file; the daemon's is rate-limited so the file is still arriving
// while it plays.
const ffmpeg = Bun.which("ffmpeg") ?? "";
// Keeps both engines off the DHT and UPnP, which reach past this machine.
// The rewrite in core's adapters/http.ts puts the address asked for in the path; this one takes it out again.
const upstream = Bun.serve({ port: 0, fetch: (req) => fetch(`http:/${new URL(req.url).pathname}`) });
process.env.SKOOP_E2E_UPSTREAM = `http://127.0.0.1:${upstream.port}`;
afterAll(() => {
  delete process.env.SKOOP_E2E_UPSTREAM;
  void upstream.stop(true);
});
// Off the ephemeral range, where a port picked at random may be taken.
const port = () => 40_000 + Math.floor(Math.random() * 9_000);
const root = mkdtempSync(join(tmpdir(), "skoop-inflight-"));
const seedDir = join(root, "seed");
mkdirSync(seedDir);
const seedPort = port();
// The prebuilt binding wants a newer glibc than some hosts have.
const seeding = await builtinEngine({ download_dir: seedDir, listen_port: seedPort }, seedDir);

if (seeding.isErr() || !ffmpeg || !ffprobe().available)
  test.skip("needs the rqbit binding, ffmpeg and ffprobe", () => {});
else {
  const seeder = seeding.value;
  mkdirSync(join(root, "m"));
  // 60 s at 5 fps, a keyframe every 2 s, B-frames; noise keeps it near 3 MB,
  // which at the engine's 200 kB/s is 15 s of downloading to play inside.
  const video = "Film.2021.1080p.mkv";
  // A subtitle track with a long gap: its next packet is far past any download front.
  const srt = join(root, "film.srt");
  await Bun.write(srt, "1\n00:00:01,000 --> 00:00:02,000\nfirst\n\n2\n00:00:58,000 --> 00:00:59,000\nlast\n");
  const args = [
    "-v error -f lavfi -i testsrc=size=320x180:rate=5,noise=alls=30:allf=t",
    `-f lavfi -i sine=r=48000 -i ${srt} -t 60 -g 10 -bf 2 -c:v libx264 -b:v 350k -c:a aac -b:a 64k -c:s srt`,
  ].flatMap((a) => a.split(" "));
  await Bun.$`${ffmpeg} ${args} ${join(seedDir, video)}`.quiet();
  const data = await Bun.file(join(seedDir, video)).bytes();
  const { bytes, infoHash } = torrentFor(video, data);
  const metainfo = Bun.serve({ port: 0, fetch: () => new Response(Buffer.from(bytes)) });
  unwrap(
    await seeder.add(
      { indexer: "test", title: video, infoHash, url: `http://127.0.0.1:${metainfo.port}/t.torrent` },
      { seedRatio: 0 },
    ),
  );

  const file = {
    library: { movies: join(root, "m"), series: join(root, "s") },
    clients: { builtin: { download_dir: join(root, "downloads"), listen_port: port(), download_kbs: 200 } },
    enrich: { skips: { enabled: false }, subtitle_timing: { enabled: false } },
  };
  const db = unwrap(openDb(":memory:"));
  const settings = unwrap(openSettings({ path: "/config.toml", file, env: {} }, db));
  const { config } = settings;
  const eng = unwrap(await builtinEngine(config.clients.builtin, root));
  const { pipeline: pl } = boot(config, db, eng);
  const auth = {
    key: unwrap(await signingKey(join(root, "k.pem"))),
    cliSecret: unwrap(await cliSecret(join(root, "cli"))),
  };
  const a = api({ pl, db, settings, images: images(join(root, "images"), { cache_mb: 64 }, null), auth });
  const server = Bun.serve({ port: 0, routes: a.routes, fetch: a.fallback });
  const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;
  const bearer = await ownerToken(`http://127.0.0.1:${server.port}`, a.setupToken() ?? "", "library:read media:read");
  const fetch = (input: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    globalThis.fetch(input, { ...init, headers: { authorization: `Bearer ${bearer}`, ...init.headers } });
  afterAll(async () => {
    a.close();
    await server.stop(true);
    await Promise.all([eng.stop(), seeder.stop(), metainfo.stop(true)]);
  });

  type File = { key: string; indexed: boolean; probed: boolean; downloading?: { downloaded: number; ready: boolean } };
  const files = async (): Promise<File[]> => (await fetch(url("/api/items/tt0000002/files"))).json();
  const until = async <T>(get: () => Promise<T | undefined>, tries = 300): Promise<T | undefined> => {
    for (let i = 0; i < tries; i++) {
      const v = await get();
      if (v !== undefined) return v;
      await Bun.sleep(100);
    }
    return undefined;
  };
  const m3u8 = () => fetch(url("/media/tt0000002/movie/hls/index.m3u8?s=a")).then((r) => r.text());
  const listed = (text: string) => text.split("\n").filter((l) => l.endsWith(".m4s?s=a")).length;

  test("a downloading title plays: indexed over the client, a growing EVENT playlist of the segments on disk, a range read, the index handed to the library file at import", async () => {
    unwrap(upsertItem(db, { imdbId: "tt0000002", kind: "movie", title: "Film", year: 2021, ids: {} }));
    const release = {
      indexer: "test",
      title: "Film.2021.1080p",
      magnet: `magnet:?xt=urn:btih:${infoHash}&x.pe=127.0.0.1:${seedPort}`,
      url: "https://site.example/dl?apikey=SECRETKEY",
    };
    unwrap(
      insertDownload(db, { imdbId: "tt0000002", episodeKey: null, release, client: "builtin", clientId: infoHash }),
    );
    unwrap(await eng.add(release, { seedRatio: 0 }));

    expect(await until(async () => (await files()).find((f) => f.downloading))).toMatchObject({
      key: "movie",
      downloading: { ready: false },
    });
    const ready = await until(async () => (await files()).find((f) => f.downloading?.ready));
    expect(ready).toMatchObject({ key: "movie", indexed: true, probed: true });
    expect((ready?.downloading?.downloaded ?? Infinity) < data.length).toBe(true);

    const playlist = await m3u8();
    expect(playlist).toContain("#EXT-X-PLAYLIST-TYPE:EVENT");
    expect(playlist).not.toContain("#EXT-X-ENDLIST");
    const n = listed(playlist);
    expect(n).toBeGreaterThan(1);
    const vtt = await fetch(url("/media/tt0000002/movie/hls/subs/e2/0.vtt?s=a"));
    const window = await fetch(url("/media/tt0000002/movie/subs/e2?from=0&to=600"));
    const still = (await files()).find((f) => f.downloading);
    expect([vtt.status, window.status]).toEqual([200, 200]);
    expect(await vtt.text()).toContain("first");
    expect(await window.text()).not.toContain("last");
    expect((still?.downloading?.downloaded ?? Infinity) < data.length).toBe(true);
    const init = await fetch(url("/media/tt0000002/movie/hls/init.mp4?s=a"));
    expect(new TextDecoder("latin1").decode(await init.bytes()).slice(4, 8)).toBe("ftyp");
    const seg = await fetch(url(`/media/tt0000002/movie/hls/${n - 1}.m4s?s=a`));
    expect(seg.status).toBe(200);
    expect(new TextDecoder("latin1").decode(await seg.bytes()).slice(4, 8)).toBe("moof");
    expect((await fetch(url("/media/tt0000002/movie/hls/14.m4s?s=a"))).status).toBe(404);
    expect(await until(async () => ((p) => (listed(p) > n ? p : undefined))(await m3u8()))).toBeDefined();
    const range = await fetch(url("/media/tt0000002/movie/file"), { headers: { range: "bytes=0-3" } });
    expect([range.status, range.headers.get("content-range")]).toEqual([206, `bytes 0-3/${data.length}`]);
    expect([...(await range.bytes())]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);

    const ended = await until(async () => ((p) => (p.includes("#EXT-X-ENDLIST") ? p : undefined))(await m3u8()), 600);
    expect(ended).toContain("#EXT-X-PLAYLIST-TYPE:VOD");
    // It takes no sign-in, so it says nothing of the indexer's key either.
    const hook = await globalThis.fetch(url(`/hooks/builtin/${infoHash}/downloaded`), { method: "POST" });
    const said = await hook.text();
    expect([hook.status, said.includes(infoHash), said.includes("SECRETKEY")]).toEqual([200, true, false]);
    const imported = await until(async () => (await files()).find((f) => !f.downloading));
    expect(imported).toMatchObject({ key: "movie", indexed: true });
    const library = join(root, "m", "Film (2021) [imdbid-tt0000002]", "Film (2021).mkv");
    expect(await Bun.file(keyframesPath(library)).exists()).toBe(true);
    expect(pl.inflightIndexes.size).toBe(0);
  }, 120_000);
}
