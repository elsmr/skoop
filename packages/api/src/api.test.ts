import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { brotliCompressSync } from "node:zlib";
import { join } from "node:path";
import {
  boot,
  CIMD_SCOPES,
  cliSecret,
  configureLog,
  ffprobe,
  images,
  openDb,
  type Db,
  openSettings,
  signingKey,
  trickplayPaths,
  enqueue,
  insertDownload,
  linkIdentity,
  createUser,
  listUsers,
  upsertItem,
  CLIENTS_KEY,
  PLAYBACK_KEY,
  deleteSetting,
  putSetting,
  signInIdentity,
} from "@skoop/core";
import { ops, API_LEVEL, type AppGrantView, type Follow, type Role } from "@skoop/contract";
import { unwrap } from "@skoop/core/test";
import { api } from "./api";
import { maskTokens } from "./otel";
import { ownerToken, ownerTokenWith } from "./fixtures/login";

// Every provider answers 404 here, and the Cast discovery stays shut: the
// daemon under test reaches nothing beyond this machine. The one document
// served is a third-party client's (https://client.example/mcp.json).
const APP = "https://client.example/mcp.json";
// A title search for "slow…" answers after SLOW_MS, past a short idle timeout.
const SLOW_MS = 6_000;
const offline = Bun.serve({
  port: 0,
  fetch: async (req) => {
    if (new URL(req.url).pathname.includes("search=slow")) await Bun.sleep(SLOW_MS);
    // Refuses with the key it was asked with, as some do; the other hands it on in its links.
    const key = new URL(req.url).searchParams.get("apikey");
    if (new URL(req.url).pathname.startsWith("/nab.example/"))
      return new Response(`<error code="100" description="Wrong key ${key}"/>`);
    if (new URL(req.url).pathname.startsWith("/site.example/s/"))
      return Response.json([
        { name: "Harbor.Lights.2017.1080p", info_hash: "a1".repeat(20), dl: `https://site.example/dl?apikey=${key}` },
      ]);
    return new URL(req.url).pathname === "/client.example/mcp.json"
      ? Response.json({
          client_id: APP,
          client_name: "Example MCP",
          redirect_uris: ["http://127.0.0.1/callback"],
          grant_types: ["authorization_code", "refresh_token"],
          token_endpoint_auth_method: "none",
        })
      : new Response(null, { status: 404 });
  },
});
process.env.SKOOP_E2E_UPSTREAM = `http://127.0.0.1:${offline.port}`;

// A real pipeline over an empty in-memory db and empty library roots, no
// clients configured: enough to exercise routing, validation and joins.
const root = mkdtempSync(join(tmpdir(), "skoop-api-"));
// Only the essential enricher: these tests watch the keyframe index land.
const file = {
  library: { movies: join(root, "m"), series: join(root, "s") },
  clients: { builtin: { download_dir: root } },
  enrich: { skips: { enabled: false }, subtitle_timing: { enabled: false } },
  auth: { oidc: { issuer: "https://id.example", client_id: "x", client_secret: "never sent", name: "Halden ID" } },
};
const settingsOf = (over: Db, raw: Record<string, unknown> = file) =>
  unwrap(openSettings({ path: "/config.toml", file: raw, env: {} }, over));
const db = unwrap(openDb(":memory:"));
const settings = settingsOf(db);
const { config } = settings;
const { pipeline: pl } = boot(config, db);
const webDir = join(root, "web");
mkdirSync(webDir, { recursive: true });
writeFileSync(join(webDir, "index.html"), "<html>app</html>");
writeFileSync(join(webDir, "app.js"), "js");
writeFileSync(join(webDir, "app.js.gz"), Bun.gzipSync("js"));
writeFileSync(join(webDir, "app.js.br"), brotliCompressSync("js"));
const web = Object.fromEntries(["index.html", "app.js", "app.js.gz", "app.js.br"].map((n) => [n, join(webDir, n)]));
const auth = {
  key: unwrap(await signingKey(join(root, "k.pem"))),
  cliSecret: unwrap(await cliSecret(join(root, "cli"))),
};
const pictures = images(join(root, "images"), { cache_mb: 64 }, null);
const a = api({ pl, db, settings, web, images: pictures, auth });
const server = Bun.serve({ port: 0, routes: a.routes, fetch: a.fallback });
const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;
const bearer = await ownerToken(
  `http://127.0.0.1:${server.port}`,
  a.setupToken() ?? "",
  "library:read media:read account watch downloads:write follows:write library:write settings:read settings:write users:read users:write",
);
// Every API call below is made as the owner; the token is in the header
// where fetch can put it and in the query where a media element would.
const fetch = (input: string, init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}) =>
  globalThis.fetch(input, { ...init, headers: { authorization: `Bearer ${bearer}`, ...init.headers } });
afterAll(() => {
  a.close();
  void server.stop(true);
  void offline.stop();
  delete process.env.SKOOP_E2E_UPSTREAM;
});

test("status joins daemon health, follows and downloads", async () => {
  a.health({ watching: ["/dl"] });
  const res = await fetch(url("/api/status"));
  expect(res.status).toBe(200);
  const health = await (await fetch(url("/health"))).json();
  expect(health).toMatchObject({ apiLevel: API_LEVEL, pid: process.pid, hooks: 0, watching: ["/dl"] });
  expect(health).not.toHaveProperty("version");
  expect(await res.json()).toEqual({
    daemon: health,
    version: "dev",
    seedRatio: expect.any(Number),
    follows: [],
    downloads: [],
    players: [],
    languages: ["en"],
    sdh: false,
    enrichers: ["keyframes"],
    indexing: [],
    pending: [],
    runs: [],
  });
});

test("hooks: malformed is 400, unknown client is 500, neither counts", async () => {
  expect((await fetch(url("/hooks/transmission/1/exploded"), { method: "POST" })).status).toBe(400);
  expect((await fetch(url("/hooks/transmission/1/downloaded"), { method: "POST" })).status).toBe(500);
  const health: { hooks: number } = await (await fetch(url("/health"))).json();
  expect(health.hooks).toBe(0);
});

test("images: behind auth, a stored poster or a registered cache key, nothing else", async () => {
  const key = pictures.cache("https://image.tmdb.org/t/p/w342/x.jpg") ?? "";
  expect(key).toMatch(/^[0-9a-f]{64}$/);
  expect((await globalThis.fetch(url(`/images/cache/${key}`))).status).toBe(401);
  expect((await fetch(url(`/images/cache/${"0".repeat(64)}`))).status).toBe(404);
  expect((await fetch(url("/images/cache/..%2F..%2Fetc%2Fpasswd"))).status).toBe(404);
  for (const store of ["posters", "backdrops", "thumbs"]) {
    expect((await fetch(url(`/images/${store}/tt1-00000000`))).status).toBe(404);
    expect((await fetch(url(`/images/${store}/tt1-00000000.jpg`))).status).toBe(404);
    expect((await fetch(url(`/images/${store}/..%2Fx`))).status).toBe(404);
  }
  expect(pictures.cache("https://evil.example/x.png")).toBeUndefined();
});

test("web: extensionless paths get the page, files are served, escapes and misses are 404", async () => {
  for (const p of ["/", "/movies", "/title/tt1"]) {
    const res = await fetch(url(p));
    expect(await res.text()).toBe("<html>app</html>");
    expect(res.headers.get("cache-control")).toBe("no-cache");
  }
  const asset = await fetch(url("/app.js"));
  expect(await asset.text()).toBe("js");
  expect(asset.headers.get("cache-control")).toContain("immutable");
  expect((await fetch(url("/nope.js"))).status).toBe(404);
  expect((await fetch(url("/movies"), { method: "POST" })).status).toBe(404);
  // fetch() normalises `..` away; only a raw request reaches the guard.
  const raw = await new Promise<string>((resolve) => {
    let out = "";
    void Bun.connect({
      hostname: "127.0.0.1",
      port: server.port ?? 0,
      socket: {
        open: (s) => {
          s.write("GET /assets/../../m/x.txt HTTP/1.0\r\n\r\n");
        },
        data: (_, d) => {
          out += d.toString();
        },
        close: () => resolve(out),
      },
    });
  });
  expect(raw).toStartWith("HTTP/1.1 404");
});

test("files carry validators; a matching one is a 304 with the cache headers", async () => {
  const first = await fetch(url("/"));
  const etag = first.headers.get("etag") ?? "";
  expect(etag).toStartWith('W/"');
  expect(first.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(first.headers.get("referrer-policy")).toBe("same-origin");
  const again = await fetch(url("/"), { headers: { "if-none-match": etag } });
  expect(again.status).toBe(304);
  expect(again.headers.get("cache-control")).toBe("no-cache");
  expect(again.headers.get("etag")).toBe(etag);
});

test("assets: a precompressed sibling is served when accepted, typed as the original", async () => {
  const plain = await fetch(url("/app.js"), { headers: { "accept-encoding": "identity" } });
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(plain.headers.get("vary")).toBe("Accept-Encoding");
  const gz = await fetch(url("/app.js"), { headers: { "accept-encoding": "gzip, deflate" } });
  expect(gz.headers.get("content-encoding")).toBe("gzip");
  expect(gz.headers.get("content-type")).toStartWith("text/javascript");
  expect(await gz.text()).toBe("js");
  const br = await fetch(url("/app.js"), { headers: { "accept-encoding": "gzip, br" } });
  expect(br.headers.get("content-encoding")).toBe("br");
  expect(await br.text()).toBe("js");
});

test("validation failures are 400 with the field named", async () => {
  const res = await fetch(url("/api/search"));
  expect(res.status).toBe(400);
  const body: { error: { scope: string; message: string } } = await res.json();
  expect(body.error.scope).toBe("api");
  expect(body.error.message).toContain("q");
  const post = await fetch(url("/api/downloads"), { method: "POST", body: JSON.stringify({ imdbId: "nope" }) });
  expect(post.status).toBe(400);
  const stream = await fetch(url("/api/downloads"), {
    method: "POST",
    body: JSON.stringify({ imdbId: "tt0000001", stream: "yes" }),
  });
  expect(stream.status).toBe(400);
  expect((await stream.json()).error.message).toContain("stream");
});

test("playback: anyone signed in reads whether play while downloading is on, only the owner sets it, and while it is off a stream is refused", async () => {
  unwrap(upsertItem(db, { imdbId: "tt0000001", kind: "movie", title: "Clip", year: 2020, ids: {} }));
  const reader = await ownerTokenWith(`http://127.0.0.1:${server.port}`, "library:read");
  const as = { authorization: `Bearer ${reader}` };
  const off = json("PUT", { stream_while_downloading: false });
  expect((await fetch(url("/api/settings/playback"), off)).status).toBe(200);
  const read = await fetch(url("/api/settings/playback"), { headers: as });
  expect([read.status, await read.json()]).toEqual([200, { streamWhileDownloading: false, source: "web" }]);
  expect((await fetch(url("/api/settings/playback"), { ...off, headers: as })).status).toBe(403);
  const stream = await fetch(url("/api/downloads"), json("POST", { imdbId: "tt0000001", stream: true }));
  expect([stream.status, (await stream.json()).error.code]).toEqual([400, "streaming_off"]);
  expect((await fetch(url("/api/settings/playback"), json("PUT", { stream_while_downloading: true }))).status).toBe(
    200,
  );
});

test("playback: with an external client set, a stream is refused until the owner turns playing while downloading on", async () => {
  unwrap(upsertItem(db, { imdbId: "tt0000001", kind: "movie", title: "Clip", year: 2020, ids: {} }));
  unwrap(deleteSetting(db, PLAYBACK_KEY));
  unwrap(putSetting(db, CLIENTS_KEY, { kind: "transmission", url: "http://127.0.0.1:9" }));
  const read = await fetch(url("/api/settings/playback"));
  expect(await read.json()).toEqual({ streamWhileDownloading: false, source: "default" });
  const stream = await fetch(url("/api/downloads"), json("POST", { imdbId: "tt0000001", stream: true }));
  expect([stream.status, (await stream.json()).error.code]).toEqual([400, "streaming_off"]);
  unwrap(deleteSetting(db, CLIENTS_KEY));
});

test("unknown ids are 404", async () => {
  expect((await fetch(url("/api/downloads/42"))).status).toBe(404);
  expect((await fetch(url("/api/downloads/42/swap"), { method: "POST", body: "{}" })).status).toBe(404);
  expect((await fetch(url("/api/follows/42"), { method: "DELETE" })).status).toBe(404);
  expect((await fetch(url("/api/downloads/abc"))).status).toBe(400);
});

test("library lists nothing for empty roots", async () => {
  expect(await (await fetch(url("/api/library"))).json()).toEqual({ rows: [], total: 0 });
});

test("trickplay: geometry on the file, sheets served, gaps are 404", async () => {
  unwrap(upsertItem(db, { imdbId: "tt0000001", kind: "movie", title: "Clip", year: 2020, ids: {} }));
  const folder = join(root, "m", "Clip (2020) [imdbid-tt0000001]");
  const video = join(folder, "Clip (2020).mkv");
  const tp = trickplayPaths(video);
  mkdirSync(tp.dir, { recursive: true });
  writeFileSync(video, "");
  writeFileSync(tp.info, JSON.stringify({ interval: 15, cols: 10, rows: 10 }));
  writeFileSync(tp.sheet(0), "jpg");

  const files: { trickplay?: unknown }[] = await (await fetch(url("/api/items/tt0000001/files"))).json();
  expect(files.map((f) => f.trickplay)).toEqual([{ interval: 15, cols: 10, rows: 10 }]);
  const sheet = await fetch(url("/media/tt0000001/movie/trickplay/0"));
  expect(sheet.status).toBe(200);
  expect(await sheet.text()).toBe("jpg");
  expect((await fetch(url("/media/tt0000001/movie/trickplay/1"))).status).toBe(404);
  expect((await fetch(url("/media/tt0000001/movie/trickplay/x"))).status).toBe(404);
});

const ffmpeg = Bun.which("ffmpeg") ?? "";
test.skipIf(!ffmpeg || !ffprobe().available)(
  "hls: unindexed is 404; indexed serves playlist, init and segments",
  async () => {
    unwrap(upsertItem(db, { imdbId: "tt0000002", kind: "movie", title: "Film", year: 2021, ids: {} }));
    const folder = join(root, "m", "Film (2021) [imdbid-tt0000002]");
    const video = join(folder, "Film (2021).mkv");
    mkdirSync(folder, { recursive: true });
    // 14 s at 5 fps, keyframes every 2 s, B-frames: segments [0,6) [6,12) [12,14).
    const gen = Bun.spawn(
      [
        ffmpeg,
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=32x18:rate=5",
        "-f",
        "lavfi",
        "-i",
        "sine=r=48000",
        "-t",
        "14",
        "-g",
        "10",
        "-bf",
        "2",
        "-c:v",
        "libx264",
        "-crf",
        "40",
        "-c:a",
        "ac3",
        "-b:a",
        "64k",
        video,
      ],
      { stderr: "pipe" },
    );
    expect(await gen.exited).toBe(0);

    const before: { indexed: boolean; offset?: number }[] = await (
      await fetch(url("/api/items/tt0000002/files"))
    ).json();
    expect(before.map((f) => f.indexed)).toEqual([false]);
    expect(before[0]?.offset).toBeUndefined();
    expect((await fetch(url("/media/tt0000002/movie/hls/index.m3u8?s=a"))).status).toBe(404);

    // On demand: the player asks, the daemon indexes ahead of any backlog.
    const queued = await fetch(url("/api/items/tt0000002/index/movie"), { method: "POST" });
    expect(await queued.json()).toEqual({ queued: 1 });
    const again = await fetch(url("/api/items/tt0000002/index/movie"), { method: "POST" });
    expect(await again.json()).toEqual({ queued: 0 });
    const snap: { indexing: unknown[]; runs: { kind: string; label: string; total: number }[] } = await (
      await fetch(url("/api/status"))
    ).json();
    expect(snap.indexing.length).toBeLessThanOrEqual(1);
    expect(snap.runs).toEqual([expect.objectContaining({ kind: "reindex", label: "Film", total: 1 })]);
    const indexed = async () => {
      for (let i = 0; i < 50; i++) {
        const fs: { indexed: boolean; offset?: number }[] = await (
          await fetch(url("/api/items/tt0000002/files"))
        ).json();
        if (fs[0]?.indexed) return fs[0];
        await Bun.sleep(100);
      }
      return undefined;
    };
    // Two B-frames at 5 fps: the remux lifts the timeline by two frames and a millisecond of margin.
    expect((await indexed())?.offset).toBeCloseTo(0.401, 3);
    const after = await (await fetch(url("/api/status"))).json();
    expect(after.indexing).toEqual([]);
    expect(after.runs).toEqual([
      expect.objectContaining({ id: 1, kind: "reindex", done: 1, pending: 0, failed: 0, running: [] }),
    ]);

    // A torrent client re-adding the file bumps its mtime: the index no longer
    // counts, and the player's ask must rebuild it rather than see a done row.
    utimesSync(video, new Date(), new Date(Date.now() + 60_000));
    const stale: { indexed: boolean }[] = await (await fetch(url("/api/items/tt0000002/files"))).json();
    expect(stale.map((f) => f.indexed)).toEqual([false]);
    expect(await (await fetch(url("/api/items/tt0000002/index/movie"), { method: "POST" })).json()).toEqual({
      queued: 1,
    });
    expect(await indexed()).toBeDefined();

    // `skoop library enrich <dir>` through the daemon: a settled row is left alone
    // (no run), forced it runs again under a manual run named for the folder.
    const post = (body: unknown) =>
      fetch(url("/api/enrich"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post({ dirs: ["/etc"] })).status).toBe(400);
    expect((await post({ dirs: [folder], only: ["trickplay"] })).status).toBe(400);
    expect(await (await post({ dirs: [folder] })).json()).toEqual({ queued: 0, skipped: [] });
    const forced = await (await post({ dirs: [folder], force: true })).json();
    expect(forced).toMatchObject({ queued: 1, skipped: [], run: { kind: "manual", label: "m/Film (2021)", total: 1 } });
    expect(await indexed()).toBeDefined();

    const playlist = await fetch(url("/media/tt0000002/movie/hls/index.m3u8?s=a"));
    expect(playlist.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    expect(playlist.headers.get("access-control-allow-origin")).toBe("*");
    // The tail closes at the probed duration, which includes the audio's last frame.
    // Older ffmpeg (4.x) puts keyframes 5 ms late, so 4 s runs read 4.005.
    const lines = (await playlist.text()).split("\n").map((l) => l.replace(/^#EXTINF:4\.00\d,$/, "#EXTINF:4.000,"));
    expect(lines[12]).toMatch(/^#EXTINF:(1\.9|2\.0)\d\d,$/);
    expect(lines.toSpliced(12, 1)).toEqual([
      "#EXTM3U",
      "#EXT-X-VERSION:7",
      "#EXT-X-TARGETDURATION:4",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      "#EXT-X-INDEPENDENT-SEGMENTS",
      '#EXT-X-MAP:URI="init.mp4?s=a"',
      "#EXTINF:4.000,",
      "0.m4s?s=a",
      "#EXTINF:4.000,",
      "1.m4s?s=a",
      "#EXTINF:4.000,",
      "2.m4s?s=a",
      "3.m4s?s=a",
      "#EXT-X-ENDLIST",
      "",
    ]);
    const init = await fetch(url("/media/tt0000002/movie/hls/init.mp4?s=a"));
    expect(init.headers.get("content-type")).toBe("video/mp4");
    expect(new TextDecoder("latin1").decode(await init.bytes()).slice(4, 8)).toBe("ftyp");
    const seg = await fetch(url("/media/tt0000002/movie/hls/2.m4s?s=a&aac"));
    expect(seg.status).toBe(200);
    const whole = await seg.bytes();
    expect(new TextDecoder("latin1").decode(whole).slice(4, 8)).toBe("moof");
    const tail = await fetch(url("/media/tt0000002/movie/hls/2.m4s?s=a&aac"), { headers: { range: "bytes=100-" } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get("content-range")).toBe(`bytes 100-${whole.length - 1}/${whole.length}`);
    expect(await tail.bytes()).toEqual(whole.subarray(100));
    // A file already playing is not looked up in the library again; an
    // unlistable root (root itself ignores the mode) proves it.
    chmodSync(join(root, "m"), 0o300);
    const unlisted = await fetch(url("/media/tt0000002/movie/hls/1.m4s?s=a&aac")).finally(() =>
      chmodSync(join(root, "m"), 0o755),
    );
    expect(unlisted.status).toBe(200);
    expect((await fetch(url("/media/tt0000002/movie/hls/4.m4s?s=a"))).status).toBe(404);
    expect((await fetch(url("/media/tt0000002/movie/hls/evil.txt?s=a"))).status).toBe(400);

    // Subtitle renditions: a sidecar becomes a track in the master and a VTT
    // segment per video segment, times lifted by the remux offset.
    writeFileSync(
      join(folder, "Film (2021).en.srt"),
      "1\n00:00:07,000 --> 00:00:08,000\nHi\n\n2\n00:00:13,500 --> 00:00:13,900\nBye\n",
    );
    const master = await (await fetch(url("/media/tt0000002/movie/hls/master.m3u8?s=a&sub=s0"))).text();
    expect(master).toContain(
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="en",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,FORCED=NO,URI="subs/s0/index.m3u8?s=a&sub=s0"',
    );
    expect(master).toMatch(
      /#EXT-X-STREAM-INF:BANDWIDTH=\d+,CODECS="avc1\.64000A,ac-3",RESOLUTION=32x18,SUBTITLES="subs"\nindex\.m3u8\?s=a&sub=s0\n$/,
    );
    const bare = await (await fetch(url("/media/tt0000002/movie/hls/master.m3u8?s=a&notext="))).text();
    expect(bare).not.toContain("#EXT-X-MEDIA");
    expect(bare).not.toContain("SUBTITLES=");
    const tp = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
    const traced = await (await fetch(url(`/media/tt0000002/movie/hls/index.m3u8?s=a&traceparent=${tp}`))).text();
    expect(traced).toContain(`\n0.m4s?s=a&traceparent=${tp}\n`);
    const injected = url(`/media/tt0000002/movie/hls/index.m3u8?s=a&traceparent=${tp}%0A%23EXT-X-ENDLIST`);
    expect((await fetch(injected)).status).toBe(400);
    const subs = await (await fetch(url("/media/tt0000002/movie/hls/subs/s0/index.m3u8?s=a"))).text();
    expect(subs.split("\n").filter((l) => l.endsWith(".vtt?s=a"))).toEqual([
      "0.vtt?s=a",
      "1.vtt?s=a",
      "2.vtt?s=a",
      "3.vtt?s=a",
    ]);
    const vtt1 = await (await fetch(url("/media/tt0000002/movie/hls/subs/s0/1.vtt?s=a"))).text();
    expect(vtt1).toMatch(
      /^WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:\d+,LOCAL:00:00:00.000\n\n00:00:07.000 --> 00:00:08.000\nHi\n$/,
    );
    const vtt3 = await (await fetch(url("/media/tt0000002/movie/hls/subs/s0/3.vtt?s=a"))).text();
    expect(vtt3).toContain("Bye");
    expect(vtt3).not.toContain("Hi");
  },
);

test("events is an SSE stream that receives published snapshots", async () => {
  const res = await fetch(url("/events"));
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  const reader = res.body?.getReader();
  if (!reader) return expect.unreachable("no body");
  const until = async (done: (s: string) => boolean, seen = ""): Promise<string> =>
    done(seen) ? seen : until(done, seen + new TextDecoder().decode((await reader.read()).value));
  await until((s) => s.includes(": connected"));
  a.publish();
  const status = (await until((s) => /event: status\ndata: .*\n/.test(s))).match(/event: status\ndata: (.*)\n/)?.[1];
  expect(status).toContain('"downloads":[]');
  await reader.cancel();
});

test("a publish pushes the library when a title landed on disk since the last push", async () => {
  const res = await fetch(url("/events"));
  const reader = res.body?.getReader();
  if (!reader) return expect.unreachable("no body");
  const statuses = (s: string) => s.match(/event: status/g)?.length ?? 0;
  const until = async (done: (s: string) => boolean, seen = ""): Promise<string> =>
    done(seen) ? seen : until(done, seen + new TextDecoder().decode((await reader.read()).value));
  await until((s) => s.includes(": connected"));
  mkdirSync(join(root, "m", "Landed (2020) [imdbid-tt0000009]"), { recursive: true });
  a.publish();
  expect(await until((s) => statuses(s) === 1 && s.includes("event: library"))).toContain('"imdbId":"tt0000009"');
  a.publish();
  a.publish();
  expect(await until((s) => statuses(s) === 2)).not.toContain("event: library");
  await reader.cancel();
});

test("the listing follows deleted episodes without a restart: the title's files, and the first one on disk", async () => {
  const show = { imdbId: "tt0000019", kind: "series", title: "Rescanned", year: 2020, ids: {} } as const;
  unwrap(upsertItem(db, show));
  const folder = join(root, "s", "Rescanned (2020) [imdbid-tt0000019]");
  mkdirSync(folder, { recursive: true });
  for (const key of ["S01E01", "S01E02", "S01E03"]) writeFileSync(join(folder, `Rescanned ${key}.mkv`), "x");
  type Row = { imdbId: string; media?: { files: number }; episodes?: { firstOwned?: string } };
  const listed = async (files: number, first: string, tries = 100): Promise<Row | undefined> => {
    const { rows }: { rows: Row[] } = await (await fetch(url("/api/library"))).json();
    const row = rows.find((r) => r.imdbId === show.imdbId);
    if ((row?.media?.files === files && row.episodes?.firstOwned === first) || tries === 0) return row;
    await Bun.sleep(20);
    return listed(files, first, tries - 1);
  };
  const drop = (key: string) => fetch(url(`/api/items/${show.imdbId}/episodes/${key}`), { method: "DELETE" });
  await listed(3, "S01E01", 5);
  expect((await drop("S01E01")).status).toBe(200);
  expect(await listed(2, "S01E02")).toMatchObject({ media: { files: 2 }, episodes: { firstOwned: "S01E02" } });
  expect((await drop("S01E02")).status).toBe(200);
  expect(await listed(1, "S01E03")).toMatchObject({ media: { files: 1 }, episodes: { firstOwned: "S01E03" } });
});

test("without a token the api is closed, the page and health are not", async () => {
  const anon = globalThis.fetch;
  expect((await anon(url("/health"))).status).toBe(200);
  expect((await anon(url("/"))).status).toBe(200);
  const res = await anon(url("/api/status"));
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toStartWith("Bearer ");
  expect((await anon(url(`/api/status?access_token=${bearer}`))).status).toBe(401);
  expect((await anon(url(`/media/tt0000001/movie/trickplay/0?access_token=${bearer}`))).status).toBe(200);
  expect((await anon(url("/api/client/torrents"))).status).toBe(401);
  // The owner has no `torrents` scope; that is the cli client's alone.
  expect((await fetch(url("/api/client/torrents"))).status).toBe(403);
});

test("casting needs a session token: a media-only one cannot start a cast and so mint itself a fresh one", async () => {
  const swap = await globalThis.fetch(url("/oauth/token"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: "skoop-web",
      subject_token: bearer,
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      scope: "media:read",
    }),
  });
  const media: { access_token: string } = await swap.json();
  const load = (token: string) =>
    globalThis.fetch(url("/api/cast/nope/load"), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ path: "/media/tt0000001/movie/file?access_token=x" }),
    });
  expect((await load(media.access_token)).status).toBe(403);
  expect((await load(await ownerTokenWith(url(""), "media:read"))).status).toBe(403);
  // Past the guard, the session token only finds there is no such device.
  expect((await load(bearer)).status).toBe(404);
});

test("protected-resource metadata: the origin's covers every grantable scope, /mcp's and /api's name themselves", async () => {
  const origin = url("");
  const meta = (path: string) =>
    globalThis.fetch(url(`/.well-known/oauth-protected-resource${path}`)).then((r) => r.json());
  expect(await meta("")).toEqual({
    resource: origin,
    authorization_servers: [origin],
    scopes_supported: [...CIMD_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Skoop",
  });
  expect(await meta("/mcp")).toMatchObject({ resource: `${origin}/mcp`, resource_name: "Skoop MCP" });
  expect(await meta("/api")).toMatchObject({ resource: `${origin}/api`, resource_name: "Skoop API" });
});

test("CORS on /mcp: a 204 preflight, and a 401 a browser client can read the challenge of; never credentials", async () => {
  const anon = globalThis.fetch;
  const preflight = await anon(url("/mcp"), {
    method: "OPTIONS",
    headers: {
      origin: "https://client.example",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, mcp-protocol-version",
    },
  });
  expect(preflight.status).toBe(204);
  expect(Object.fromEntries(preflight.headers)).toMatchObject({
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "access-control-allow-headers":
      "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
    "access-control-max-age": "86400",
  });
  const refused = await anon(url("/mcp"), { method: "POST", headers: { origin: "https://client.example" } });
  expect(refused.status).toBe(401);
  expect(refused.headers.get("www-authenticate")).toContain("resource_metadata=");
  expect(refused.headers.get("access-control-allow-origin")).toBe("*");
  expect(refused.headers.get("access-control-expose-headers")).toBe(
    "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
  );
  const documents = await Promise.all(
    ["", "/mcp", "/api"].map((p) => anon(url(`/.well-known/oauth-protected-resource${p}`))),
  );
  for (const res of [preflight, refused, ...documents]) {
    expect(res.headers.get("access-control-allow-origin"), res.url).toBe("*");
    expect(res.headers.has("access-control-allow-credentials"), res.url).toBe(false);
  }
});

const json = (method: string, body: unknown) => ({
  method,
  headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
  body: JSON.stringify(body),
});

test("candidates with no indexers says so; a web-managed one takes part at once", async () => {
  upsertItem(db, { imdbId: "tt0000009", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} })._unsafeUnwrap();
  const before: { candidates: unknown[]; outcomes: unknown[]; reason?: string; free?: number; keep: number } = await (
    await fetch(url("/api/items/tt0000009/candidates"))
  ).json();
  expect(before).toMatchObject({ candidates: [], outcomes: [], reason: "no indexers configured", keep: 20e9 });
  expect(before.free).toBeNumber();

  const spec = { kind: "custom", url: `${url("/nowhere")}?q={query}`, format: "json" };
  const bad = await fetch(url("/api/indexers"), json("POST", { name: "bad name!", spec }));
  expect(bad.status).toBe(400);
  const saved = await fetch(url("/api/indexers"), json("POST", { name: "local", spec }));
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ name: "local", source: "web", enabled: true, check: { ok: false } });

  const after: { outcomes: { indexer: string; error?: string }[]; reason?: string } = await (
    await fetch(url("/api/items/tt0000009/candidates"))
  ).json();
  expect(after.outcomes.map((o) => o.indexer)).toEqual(["local"]);
  expect(after.reason).toStartWith("all 1 indexers failed: local");

  expect((await fetch(url("/api/indexers/local"), json("PATCH", { enabled: false }))).status).toBe(200);
  const off: { reason?: string } = await (await fetch(url("/api/items/tt0000009/candidates"))).json();
  expect(off.reason).toBe("no indexers configured");
  expect(await (await fetch(url("/api/indexers/local"), { method: "DELETE" })).json()).toEqual({ deleted: true });
  expect((await fetch(url("/api/indexers/local"), { method: "DELETE" })).status).toBe(404);
});

test("indexers: their API keys leave only in the export, which takes settings:write, and an edit without one keeps it", async () => {
  const KEYS = {
    torznab: "torznabkey1",
    custom: "customkey2",
    path: "a1b2c3d4e5f6a7b8c9",
    tracker: "f0e1d2c3b4a5968778",
  };
  const custom = `https://site.example/s/${KEYS.path}?q={query}&apikey=${KEYS.custom}`;
  const lines = [
    `https://nab.example/api?apikey=${KEYS.torznab}#name=nab&format=torznab`,
    `${custom}#name=site&format=json&title=name&hash=info_hash&link=dl&tracker=${encodeURIComponent(`https://t.example/${KEYS.tracker}/announce`)}`,
    // Refused, with what could be told of it.
    `https://nab.example/other/api?apikey=${KEYS.torznab}`,
    "nonsense",
  ];
  const answers: string[] = [];
  const ask = async (path: string, init?: Parameters<typeof fetch>[1]) => {
    const text = await (await fetch(url(path), init)).text();
    answers.push(text);
    return JSON.parse(text);
  };
  expect((await fetch(url("/api/indexers/import"), json("POST", { lines: [] }))).status).toBe(400);
  const got = await ask("/api/indexers/import", json("POST", { lines }));
  expect(got).toMatchObject([
    { indexer: { name: "nab", source: "web", spec: { api_key: "" } }, check: { ok: false } },
    {
      indexer: { name: "site", spec: { url: "https://site.example/s/***?q={query}&apikey=***" } },
      check: { ok: true },
    },
    { check: { ok: false }, spec: { kind: "torznab", api_key: "" } },
    { check: { ok: false, code: "indexer_bad_url" } },
  ]);

  // Edited as the page does it: with what it was sent.
  for (const { indexer } of got.slice(0, 2)) {
    await ask(`/api/indexers/${indexer.name}`, json("PATCH", { spec: indexer.spec }));
    await ask("/api/indexers/test", json("POST", { name: indexer.name, spec: indexer.spec }));
    await ask("/api/indexers", json("POST", { name: indexer.name, spec: indexer.spec }));
  }
  const exported = () => fetch(url("/api/indexers/export")).then((r) => r.json());
  expect((await exported()).lines).toEqual(
    lines.slice(0, 2).map((l) => expect.stringContaining(l.split("#")[0] ?? "")),
  );
  expect((await exported()).lines[1]).toContain(KEYS.tracker);
  const stray = await fetch(url("/api/indexers"), json("POST", { name: "new", spec: got[1].indexer.spec }));
  expect([stray.status, (await stray.json()).error.code]).toEqual([400, "indexer_key_missing"]);

  // The releases' own links carry it as well; a download of one is in every list from here on.
  upsertItem(db, { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} })._unsafeUnwrap();
  const found = await ask("/api/items/tt0000001/candidates");
  expect(found.candidates[0].release.title).toBe("Harbor.Lights.2017.1080p");
  const release = {
    indexer: "site",
    title: "Linked.2017",
    url: `https://site.example/dl?apikey=${KEYS.custom}`,
    magnet: `magnet:?xt=urn:btih:${"2".repeat(40)}&tr=https%3A%2F%2Ft.example%2F${KEYS.tracker}%2Fannounce`,
  };
  const row = unwrap(
    insertDownload(db, { imdbId: "tt0000001", episodeKey: null, release, client: "builtin", clientId: "2".repeat(40) }),
  );
  await ask(`/api/downloads/${row.id}`);
  const reads = Object.values(ops).filter(
    (o) => o.method === "GET" && !o.path.includes(":") && o.path !== "/api/indexers/export",
  );
  for (const o of reads) answers.push(await (await fetch(url(o.path))).text());
  answers.push(await (await fetch(url("/api/health?remote"))).text());
  await ask(`/api/downloads/${row.id}`, { method: "DELETE" });
  expect(answers.join("\n")).toContain("Linked.2017");
  for (const key of Object.values(KEYS)) expect(answers.filter((t) => t.includes(key))).toEqual([]);

  const reader = await ownerTokenWith(`http://127.0.0.1:${server.port}`, "settings:read");
  const as = { headers: { authorization: `Bearer ${reader}` } };
  expect((await fetch(url("/api/indexers"), as)).status).toBe(200);
  expect((await fetch(url("/api/indexers/export"), as)).status).toBe(403);
  // Asked for by a name only config.toml can give, it is looked up, not refused for its spelling.
  expect((await fetch(url("/api/indexers/test"), json("POST", { name: "My Site" }))).status).toBe(404);
  for (const n of ["nab", "site"])
    expect((await fetch(url(`/api/indexers/${n}`), { method: "DELETE" })).status).toBe(200);
}, 30_000);

test("trackers: with none in config the web list is in force; an empty PUT clears it", async () => {
  const initial: { source: string } = await (await fetch(url("/api/settings/trackers"))).json();
  expect(initial.source).toBe("web");
  expect((await fetch(url("/api/settings/trackers"), json("PUT", { trackers: ["ftp://nope"] }))).status).toBe(400);
  const set = await (
    await fetch(url("/api/settings/trackers"), json("PUT", { trackers: ["udp://t.example:6969/announce"] }))
  ).json();
  expect(set).toEqual({ trackers: ["udp://t.example:6969/announce"], source: "web" });
  const reset: { trackers: string[] } = await (
    await fetch(url("/api/settings/trackers"), json("PUT", { trackers: [] }))
  ).json();
  expect(reset.trackers).toEqual([]);
});

test("quality: web profiles join the builtins; taken ids, base loops and a vanished default are refused", async () => {
  type View = { default: { name: string; source: string }; profiles: { id: string; source: string }[] };
  const initial: View = await (await fetch(url("/api/settings/quality"))).json();
  expect(initial.default).toEqual({ name: "uhd", source: "default" });
  expect(initial.profiles.map((p) => p.id)).toEqual(["uhd", "hd", "compact"]);
  const put = (body: unknown) => fetch(url("/api/settings/quality"), json("PUT", body));
  expect((await put({ profiles: { hd: {} } })).status).toBe(400);
  expect((await put({ profiles: { "Bad Id": {} } })).status).toBe(400);
  expect((await put({ profiles: { a: { base: "b" }, b: { base: "a" } } })).status).toBe(400);
  expect((await put({ profile: "nope", profiles: {} })).status).toBe(400);
  const saved: View = await (await put({ profile: "tv", profiles: { tv: { base: "hd", codecs: ["x265"] } } })).json();
  expect(saved.default).toEqual({ name: "tv", source: "web" });
  expect(saved.profiles.at(-1)).toMatchObject({ id: "tv", source: "web", layer: { base: "hd" } });
  const detail: { profiles: { options: { id: string }[]; default: string } } = await (
    await fetch(url("/api/items/tt0000001"))
  ).json();
  expect(detail.profiles.default).toBe("tv");
  expect(detail.profiles.options.map((o) => o.id)).toContain("tv");
  expect((await put({ profile: "tv", profiles: {} })).status).toBe(400);
  expect((await put({ profiles: {} })).status).toBe(200);
});

test("settings: an owner saves by key and a change counts at once; secrets only say they are set", async () => {
  type View = { settings: { key: string; source: string; set: boolean; [more: string]: unknown }[] };
  const patch = (body: unknown) => fetch(url("/api/settings"), json("PATCH", body));
  const of = async (res: Response, key: string) => {
    const view: View = await res.json();
    return view.settings.find((s) => s.key === key);
  };
  expect(await of(await fetch(url("/api/settings")), "auth.oidc.client_secret")).toEqual({
    key: "auth.oidc.client_secret",
    source: "config",
    where: "/config.toml",
    locked: true,
    secret: true,
    set: true,
    restart: true,
    pending: false,
  });
  const saved = await patch({ "metadata.tmdb.api_key": "tmdb-secret", "handoff.seed_ratio": 3 });
  const text = await saved.clone().text();
  expect(await of(saved, "metadata.tmdb.api_key")).toMatchObject({ source: "web", set: true });
  expect(text + (await (await fetch(url("/api/settings"))).text())).not.toMatch(/tmdb-secret|never sent/);
  expect(pl.meta.names("movie")).toContain("tmdb");
  expect(await (await fetch(url("/api/status"))).json()).toMatchObject({ seedRatio: 3 });
  const locked = await patch({ "auth.oidc.issuer": "https://other.example", "handoff.seed_ratio": 4 });
  expect([locked.status, await locked.json()]).toMatchObject([400, { error: { code: "setting_locked" } }]);
  expect(await (await fetch(url("/api/status"))).json()).toMatchObject({ seedRatio: 3 });
  expect((await patch({ "metadata.tmdb.api_key": null, "handoff.seed_ratio": null })).status).toBe(200);
  expect(pl.meta.names("movie")).not.toContain("tmdb");
});

test("settings: what a manager may do does not reach them", async () => {
  const narrow = await ownerTokenWith(url(""), "library:read downloads:write follows:write library:write");
  const as = (method: string) =>
    globalThis.fetch(url("/api/settings"), {
      method,
      headers: { authorization: `Bearer ${narrow}`, "content-type": "application/json" },
      ...(method === "PATCH" && { body: "{}" }),
    });
  expect([(await as("GET")).status, (await as("PATCH")).status]).toEqual([403, 403]);
});

test("clients: an unreachable client is refused, not saved", async () => {
  const initial = await (await fetch(url("/api/settings/clients"))).json();
  expect(initial).toEqual({ source: "builtin" });
  const res = await fetch(
    url("/api/settings/clients"),
    json("PUT", { kind: "transmission", url: "http://127.0.0.1:1" }),
  );
  expect(res.status).toBe(400);
  expect(await (await fetch(url("/api/settings/clients"))).json()).toEqual({ source: "builtin" });
  expect(await (await fetch(url("/api/settings/clients"), { method: "DELETE" })).json()).toEqual({
    source: "builtin",
  });
});

test("health lists the instance and local checks; ?remote adds the services", async () => {
  type Report = {
    instance: { pid: number; version: string; webVersion: string };
    checks: { name: string; group?: string }[];
  };
  const h: Report = await (await fetch(url("/api/health"))).json();
  expect(h.instance).toMatchObject({ pid: process.pid, version: "dev", webVersion: "dev" });
  expect(h.checks.map((c) => c.name)).toEqual(expect.arrayContaining(["config", "db", "movies", "indexers"]));
  expect(h.checks.map((c) => c.name)).not.toContain("cinemeta");
  const r: Report = await (await fetch(url("/api/health?remote"))).json();
  expect(r.checks.map((c) => c.name)).toContain("cinemeta");
});

test("users: create, change role, keep the last owner, delete", async () => {
  const list: { id: number; name: string; role: string; createdAt: string; active: boolean }[] = await (
    await fetch(url("/api/users"))
  ).json();
  expect(list).toEqual([
    { id: expect.any(Number), name: "owner", role: "owner", createdAt: expect.any(String), active: true },
  ]);
  const owner = list[0]?.id ?? 0;
  expect(
    (await fetch(url("/api/users"), json("POST", { name: "kid", role: "viewer", password: "short" }))).status,
  ).toBe(400);
  const kid: { id: number; role: string } = await (
    await fetch(url("/api/users"), json("POST", { name: "kid", role: "viewer", password: "long enough" }))
  ).json();
  expect(kid.role).toBe("viewer");
  const promoted: { role: string } = await (
    await fetch(url(`/api/users/${kid.id}`), json("PATCH", { role: "manager" }))
  ).json();
  expect(promoted.role).toBe("manager");
  expect((await fetch(url(`/api/users/${owner}`), json("PATCH", { role: "viewer" }))).status).toBe(400);
  expect((await fetch(url(`/api/users/${owner}`), { method: "DELETE" })).status).toBe(400);
  expect(await (await fetch(url(`/api/users/${kid.id}`), { method: "DELETE" })).json()).toEqual({ deleted: true });
});

test("users: an owner turns someone off and on, never the last owner", async () => {
  const send = (id: number, body: unknown) => fetch(url(`/api/users/${id}`), json("PATCH", body));
  const { id }: { id: number } = await (
    await fetch(url("/api/users"), json("POST", { name: "sam", role: "viewer", password: "long enough" }))
  ).json();
  const token = await ownerTokenWith(url(""), "account", { name: "sam", password: "long enough" });
  const me = async () =>
    (await globalThis.fetch(url("/api/me"), { headers: { authorization: `Bearer ${token}` } })).status;
  expect(await me()).toBe(200);
  expect(await (await send(id, { active: false })).json()).toMatchObject({ name: "sam", active: false });
  expect(await me()).toBe(401);
  // Off already, so nothing to undo or do again.
  expect(await (await send(id, { active: false, role: "manager" })).json()).toMatchObject({ active: false });
  expect(await (await send(id, { active: true })).json()).toMatchObject({ role: "manager", active: true });
  const owner = unwrap(listUsers(db)).find((u) => u.name === "owner")?.id ?? 0;
  const refused = await send(owner, { active: false });
  expect([refused.status, (await refused.json()).error.code]).toEqual([400, "last_owner"]);
  expect((await fetch(url(`/api/users/${id}`), { method: "DELETE" })).status).toBe(200);
});

test("users: someone who signs in at the provider in config.toml is listed with its name", async () => {
  const added = ["https://id.example", "https://gone.example"].map(
    (issuer) => unwrap(signInIdentity(db, { issuer, subject: "s", name: "lena" })).user?.id,
  );
  const list: { id: number; provider?: string }[] = await (await fetch(url("/api/users"))).json();
  const provider = (id?: number) => list.find((u) => u.id === id)?.provider;
  expect(added.map(provider)).toEqual(["Halden ID", undefined]);
  expect(list.filter((u) => u.provider !== undefined)).toHaveLength(1);
  // A change answers with the same row, which the page puts in the place of the old one.
  const patched = await fetch(url(`/api/users/${added[0]}`), json("PATCH", { role: "manager" }));
  expect(await patched.json()).toMatchObject({ role: "manager", provider: "Halden ID" });
  for (const id of added) expect((await fetch(url(`/api/users/${id}`), { method: "DELETE" })).status).toBe(200);
});

test.each([
  ["their sign-in goes", "DELETE FROM oauth_tokens"],
  ["they are turned off", `UPDATE users SET off_by = '["owner"]'`],
])("an open /events stream ends when %s", async (_, way) => {
  const own = unwrap(openDb(":memory:"));
  const its = api({ pl, db: own, settings: settingsOf(own), web, images: pictures, auth });
  const srv = Bun.serve({ port: 0, routes: its.routes, fetch: its.fallback });
  const at = `http://127.0.0.1:${srv.port}`;
  const token = await ownerToken(at, its.setupToken() ?? "", "library:read");
  const res = await globalThis.fetch(`${at}/events`, { headers: { authorization: `Bearer ${token}` } });
  const reader = res.body?.getReader();
  const ended = (async () => {
    for (;;) if ((await reader?.read())?.done !== false) return true;
  })();
  const still = () => Promise.race([ended, Bun.sleep(100).then(() => false)]);
  its.publish();
  expect(await still()).toBe(false);
  own.$client.run(way);
  its.publish();
  expect(await still()).toBe(true);
  its.close();
  await srv.stop(true);
});

test("an open /events stream of the CLI goes on after its short token's row is gone", async () => {
  const asked = await globalThis.fetch(url("/oauth/token"), {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`skoop-cli:${auth.cliSecret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "library:read" }),
  });
  const { access_token: token }: { access_token: string } = await asked.json();
  const res = await globalThis.fetch(url("/events"), { headers: { authorization: `Bearer ${token}` } });
  const reader = res.body?.getReader();
  await reader?.read();
  db.$client.run("DELETE FROM oauth_tokens WHERE client_id = 'skoop-cli'");
  a.publish();
  const next = await reader?.read();
  expect(next?.done).toBe(false);
  await reader?.cancel();
});

test("users: a role that follows the groups is not the owner's to change; everything else about them is", async () => {
  const oidc = { issuer: "https://id.example", client_id: "x", client_secret: "never sent", name: "Halden ID" };
  const own = unwrap(openDb(":memory:"));
  const grouped = settingsOf(own, { auth: { oidc: { ...oidc, viewer_groups: ["family"] } } });
  const its = api({ pl, db: own, settings: grouped, web, images: pictures, auth });
  const srv = Bun.serve({ port: 0, routes: its.routes, fetch: its.fallback });
  const at = `http://127.0.0.1:${srv.port}`;
  const token = await ownerToken(at, its.setupToken() ?? "", "users:read users:write account");
  const send = (path: string, method = "GET", body?: unknown) =>
    globalThis.fetch(`${at}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const person = (issuer: string, name: string) => unwrap(signInIdentity(own, { issuer, subject: "s", name })).user?.id;
  const [lena, old] = [person(oidc.issuer, "lena"), person("https://gone.example", "old")];
  const list: { name: string; provider?: string; roleFromGroups?: string }[] = await (await send("/api/users")).json();
  expect(Object.fromEntries(list.map((u) => [u.name, [u.provider, u.roleFromGroups]]))).toEqual({
    owner: [undefined, undefined],
    lena: ["Halden ID", "sets"],
    old: [undefined, undefined],
  });
  // What each may do about it themselves.
  const mine = await (await send("/api/me/provider")).json();
  expect(mine).toEqual({ provider: "Halden ID", password: true, roleFromGroups: true, managed: false });
  const refused = await send(`/api/users/${lena}`, "PATCH", { role: "manager", name: "magda" });
  expect([refused.status, (await refused.json()).error.code]).toEqual([400, "role_from_groups"]);
  // They can be turned off all the same, and on again unless their groups keep them off.
  const turn = async (active: boolean) => {
    const res = await send(`/api/users/${lena}`, "PATCH", { active });
    const said = await res.json();
    return res.ok ? [said.active, said.activeFrom] : said.error.code;
  };
  const signsIn = (role: Role | null) =>
    unwrap(signInIdentity(own, { issuer: oidc.issuer, subject: "s", name: "lena", role })).kind;
  expect(await turn(false)).toEqual([false, undefined]);
  expect(signsIn("viewer")).toBe("off");
  expect(await turn(true)).toEqual([true, undefined]);
  expect(signsIn(null)).toBe("refused");
  expect(await turn(true)).toBe("active_from_groups");
  // Off for both reasons: a group takes back only its own.
  expect(await turn(false)).toEqual([false, "groups"]);
  expect(signsIn("viewer")).toBe("off");
  expect([await turn(true), signsIn("viewer")]).toEqual([[true, undefined], "in"]);
  // The role they have is no change.
  expect((await send(`/api/users/${lena}`, "PATCH", { role: "viewer", name: "magda" })).status).toBe(200);
  expect((await send(`/api/users/${old}`, "PATCH", { role: "manager" })).status).toBe(200);
  expect(Object.fromEntries(unwrap(listUsers(own)).map((u) => [u.name, u.role]))).toEqual({
    magda: "viewer",
    old: "manager",
    owner: "owner",
  });
  expect((await send(`/api/users/${lena}`, "DELETE")).status).toBe(200);
  // An owner who signs in at the provider in use counts as one who can.
  person(oidc.issuer, "ines");
  own.$client.run("UPDATE users SET role = 'owner' WHERE name = 'ines'");
  const me = unwrap(listUsers(own)).find((u) => u.name === "owner")?.id;
  expect((await send(`/api/users/${me}`, "PATCH", { role: "viewer" })).status).toBe(200);
  its.close();
  await srv.stop(true);
});

test("users: whom the provider sent over SCIM: an owner can turn them off, but not on again when the provider did", async () => {
  const token = "t".repeat(40);
  const own = unwrap(openDb(":memory:"));
  const managed = settingsOf(own, {
    auth: {
      oidc: { issuer: "https://id.example", client_id: "x", client_secret: "never sent", name: "Halden ID" },
      scim: { token, token_expires: "2999-12-31", viewer_groups: ["family"] },
    },
  });
  const its = api({ pl, db: own, settings: managed, web, images: pictures, auth });
  const srv = Bun.serve({ port: 0, routes: its.routes, fetch: its.fallback });
  const at = `http://localhost:${srv.port}`;
  const mine = await ownerToken(at, its.setupToken() ?? "", "users:read users:write account");
  const send = async (as: string, path: string, method = "GET", body?: unknown) => {
    const res = await globalThis.fetch(`${at}${path}`, {
      method,
      headers: { authorization: `Bearer ${as}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, headers: res.headers, json: await res.json() };
  };
  // Never the web app's page, nor an ETag that a PUT may not have.
  const unknown = await send(token, "/scim/v2/Nothing");
  expect([unknown.status, unknown.headers.get("content-type")]).toEqual([404, "application/scim+json"]);
  const list = await send(token, "/scim/v2/Users");
  expect([list.status, list.headers.get("etag")]).toEqual([200, null]);

  const made = await send(token, "/scim/v2/Users", "POST", { userName: "lena", externalId: "s" });
  expect(made.headers.get("etag")).toBeNull();
  const lena = async () => (await send(mine, "/api/users")).json.find((u: { name: string }) => u.name === "lena");
  // In no group yet.
  expect(await lena()).toMatchObject({
    active: false,
    activeFrom: "groups",
    provider: "Halden ID",
    managed: true,
    roleFromGroups: "sets",
  });
  await send(token, "/scim/v2/Groups", "POST", { displayName: "family", members: [{ value: made.json.id }] });
  const { id } = await lena();
  const turn = async (active: boolean) => {
    const { status, json: said } = await send(mine, `/api/users/${id}`, "PATCH", { active });
    return status === 200 ? said.active : said.error.code;
  };
  const provider = (active: boolean) =>
    send(token, `/scim/v2/Users/${made.json.id}`, "PUT", { userName: "lena", active });
  expect([await turn(false), await turn(true)]).toEqual([false, true]);
  await provider(false);
  expect([await turn(true), (await lena()).activeFrom]).toEqual(["active_from_provider", "provider"]);
  expect(await turn(false)).toBe(false);
  await provider(true);
  expect([(await lena()).active, await turn(true)]).toEqual([false, true]);
  its.close();
  await srv.stop(true);
});

test("users: a linked account's role is the owner's to give, up to what its groups allowed the last time", async () => {
  const oidc = { issuer: "https://id.example", client_id: "x", client_secret: "never sent", name: "Halden ID" };
  const own = unwrap(openDb(":memory:"));
  const grouped = settingsOf(own, { auth: { oidc: { ...oidc, viewer_groups: ["family"] } } });
  const its = api({ pl, db: own, settings: grouped, web, images: pictures, auth });
  const srv = Bun.serve({ port: 0, routes: its.routes, fetch: its.fallback });
  const at = `http://127.0.0.1:${srv.port}`;
  const token = await ownerToken(at, its.setupToken() ?? "", "users:read users:write account");
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const get = async (path: string) => (await globalThis.fetch(`${at}${path}`, { headers })).json();
  const give = async (id: number, role: Role) => {
    const res = await globalThis.fetch(`${at}/api/users/${id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ role }),
    });
    return res.ok ? "ok" : (await res.json()).error;
  };
  const add = (name: string, role: Role, there: { name?: string; role?: Role }) => {
    const { id } = unwrap(createUser(own, { name, role, passwordHash: "x" }));
    expect(unwrap(linkIdentity(own, id, { issuer: oidc.issuer, subject: name, ...there })).kind).toBe("linked");
    return id;
  };
  const omar = add("omar", "manager", { name: "omar.there", role: "manager" });
  // Before groups were set; they have not signed in there since.
  const nora = add("nora", "viewer", {});
  const list: { name: string; roleFromGroups?: string; roleUpTo?: string }[] = await get("/api/users");
  const seen = (name: string) => list.filter((u) => u.name === name).map((u) => [u.roleFromGroups, u.roleUpTo]);
  expect([seen("omar"), seen("nora")]).toEqual([[["limits", "manager"]], [["limits", undefined]]]);

  expect(await give(omar, "owner")).toMatchObject({ code: "role_above_groups", params: { role: "manager" } });
  expect([await give(omar, "viewer"), await give(omar, "manager"), await give(nora, "manager")]).toEqual([
    "ok",
    "ok",
    "ok",
  ]);

  const turn = async (active: boolean) => {
    const res = await globalThis.fetch(`${at}/api/users/${omar}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ active }),
    });
    return res.ok ? "ok" : (await res.json()).error.code;
  };
  expect([await turn(false), await turn(true)]).toEqual(["ok", "ok"]);
  own.$client.run(`UPDATE users SET off_by = '["groups"]' WHERE name = 'omar'`);
  expect(await turn(true)).toBe("active_from_groups");

  const owner = unwrap(listUsers(own)).find((u) => u.name === "owner")?.id ?? 0;
  expect(await get("/api/me/provider")).not.toHaveProperty("linked");
  unwrap(linkIdentity(own, owner, { issuer: oidc.issuer, subject: "me" }));
  expect(await get("/api/me/provider")).toMatchObject({ linked: {} });
  // Refreshed at each sign-in there.
  unwrap(signInIdentity(own, { issuer: oidc.issuer, subject: "me", name: "me.there" }));
  expect(await get("/api/me/provider")).toMatchObject({ linked: { as: "me.there" } });
  its.close();
  await srv.stop(true);
});

test("users: two owners who demote each other at once leave one", async () => {
  const own = unwrap(openDb(":memory:"));
  const two = api({ pl: boot(config, own).pipeline, db: own, settings: settingsOf(own), web, images: pictures, auth });
  const srv = Bun.serve({ port: 0, routes: two.routes, fetch: two.fallback });
  const at = `http://127.0.0.1:${srv.port}`;
  const first = await ownerToken(at, two.setupToken() ?? "", "users:read users:write");
  const send = (token: string, path: string, method: string, body: unknown) =>
    globalThis.fetch(`${at}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const who = { name: "second", password: "long enough" };
  expect((await send(first, "/api/users", "POST", { ...who, role: "owner" })).status).toBe(200);
  const second = await ownerTokenWith(at, "users:write", who);
  const id = (name: string) => unwrap(listUsers(own)).find((u) => u.name === name)?.id;
  // Hashing the new password takes a while: time for the other to slip in between a check and a change.
  const demote = { role: "viewer", password: "another one" };
  const answers = await Promise.all([
    send(first, `/api/users/${id("second")}`, "PATCH", demote),
    send(second, `/api/users/${id("owner")}`, "PATCH", demote),
  ]);
  expect(answers.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([200, 400]);
  expect(unwrap(listUsers(own)).filter((u) => u.role === "owner")).toHaveLength(1);
  two.close();
  await srv.stop(true);
});

test("a deleted user's token does not act as the user added next", async () => {
  const add = async (name: string): Promise<{ id: number }> =>
    (await fetch(url("/api/users"), json("POST", { name, role: "viewer", password: "long enough" }))).json();
  const leaver = await add("leaver");
  const token = await ownerTokenWith(url(""), "account", { name: "leaver", password: "long enough" });
  const me = () => globalThis.fetch(url("/api/me"), { headers: { authorization: `Bearer ${token}` } });
  expect(await (await me()).json()).toEqual({ name: "leaver", role: "viewer" });

  expect((await fetch(url(`/api/users/${leaver.id}`), { method: "DELETE" })).status).toBe(200);
  const joiner = await add("joiner");
  const after = await me();
  expect([after.status, await after.json()]).toEqual([401, { error: "signed out" }]);
  expect((await fetch(url(`/api/users/${joiner.id}`), { method: "DELETE" })).status).toBe(200);
});

// Signs `name` in on the login page and lets the third-party client at APP
// reach /mcp as them: the login cookie and the client's tokens.
const appGrant = async (name: string, password: string, at = url) => {
  const origin = at("");
  const sameSite = { "content-type": "application/json", "sec-fetch-site": "same-origin" };
  const login = await globalThis.fetch(at("/oauth/login"), {
    method: "POST",
    headers: sameSite,
    body: JSON.stringify({ name, password }),
  });
  const session = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const verifier = "w".repeat(43);
  const q = new URLSearchParams({
    response_type: "code",
    client_id: APP,
    redirect_uri: "http://127.0.0.1:43123/callback",
    scope: "library:read",
    state: "s",
    code_challenge: new Bun.CryptoHasher("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${origin}/mcp`,
  });
  const decided = await globalThis.fetch(at("/oauth/consent"), {
    method: "POST",
    headers: { ...sameSite, cookie: session },
    body: JSON.stringify({ request: q.toString(), approve: true, scopes: ["library:read"] }),
  });
  const { redirect }: { redirect: string } = await decided.json();
  const issued = await globalThis.fetch(at("/oauth/token"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: APP,
      code: new URL(redirect).searchParams.get("code") ?? "",
      redirect_uri: "http://127.0.0.1:43123/callback",
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    }),
  });
  const tokens: { access_token: string; refresh_token: string } = await issued.json();
  return { session, access: tokens.access_token, refresh: tokens.refresh_token };
};
const refreshApp = (refresh: string) =>
  globalThis.fetch(url("/oauth/token"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: APP, refresh_token: refresh }),
  });

test("a request whose body was held back until its sender was turned off does nothing", async () => {
  // Sends the first half, and the rest when told.
  const held = (path: string, method: string, token: string, body: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    const { promise: told, resolve: finish } = Promise.withResolvers<void>();
    const answer = globalThis.fetch(url(path), {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: new ReadableStream<Uint8Array>({
        start: async (c) => {
          c.enqueue(bytes.slice(0, 5));
          await told;
          c.enqueue(bytes.slice(5));
          c.close();
        },
      }),
    });
    return { finish, status: () => answer.then((r) => r.status) };
  };
  const who = { name: "mallory", password: "long enough" };
  const { id }: { id: number } = await (await fetch(url("/api/users"), json("POST", { ...who, role: "owner" }))).json();
  const token = await ownerTokenWith(url(""), "users:read users:write", who);
  const { access } = await appGrant(who.name, who.password);
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const back = { name: "backdoor", role: "owner", password: "long enough" };
  const all = () => [
    held(`/api/users/${id}`, "PATCH", token, { active: true, name: "mallory2" }),
    held("/api/users", "POST", token, back),
    held("/mcp", "POST", access, list),
  ];
  const [self, ...rest] = all();
  self?.finish();
  expect(await self?.status()).toBe(200);
  const off = all();
  await Bun.sleep(100);
  expect((await fetch(url(`/api/users/${id}`), json("PATCH", { active: false }))).status).toBe(200);
  for (const r of [...rest, ...off]) r.finish();
  expect(await Promise.all([...rest, ...off].map((r) => r.status()))).toEqual([401, 401, 401, 401, 401]);
  const users = unwrap(listUsers(db));
  expect(users.find((u) => u.id === id)).toMatchObject({ name: "mallory2", active: false });
  expect(users.some((u) => u.name === "backdoor")).toBe(false);
  // An answer to the same, whole, is one.
  expect((await fetch(url(`/api/users/${id}`), json("PATCH", { active: true }))).status).toBe(200);
  const again = held("/mcp", "POST", (await appGrant("mallory2", who.password)).access, list);
  again.finish();
  expect(await again.status()).toBe(200);
  expect((await fetch(url(`/api/users/${id}`), { method: "DELETE" })).status).toBe(200);
});

test("connected apps: a third-party grant is listed for its user and the owner, and revoking it ends its refresh token", async () => {
  const before = Temporal.Now.instant().round({ smallestUnit: "second", roundingMode: "floor" });
  const { refresh } = await appGrant("owner", "correct horse");
  const apps: AppGrantView[] = await (await fetch(url("/api/me/apps"))).json();
  expect(apps).toEqual([
    {
      client: APP,
      verified: true,
      resources: ["mcp"],
      scopes: ["library:read"],
      grantedAt: expect.any(String),
      lastUsed: expect.any(String),
    },
  ]);
  expect(Temporal.Instant.compare(Temporal.Instant.from(apps[0]?.grantedAt ?? ""), before)).toBeGreaterThanOrEqual(0);
  const users: { id: number; name: string }[] = await (await fetch(url("/api/users"))).json();
  const owner = users.find((u) => u.name === "owner")?.id ?? 0;
  expect(await (await fetch(url(`/api/users/${owner}/apps`))).json()).toEqual(apps);

  // A refresh keeps the grant and moves its last use.
  const next: { refresh_token: string } = await (await refreshApp(refresh)).json();
  expect(next.refresh_token).toBeString();

  const query = `?client=${encodeURIComponent(APP)}`;
  expect((await fetch(url("/api/me/apps?client=skoop-web"), { method: "DELETE" })).status).toBe(404);
  expect(await (await fetch(url(`/api/me/apps${query}`), { method: "DELETE" })).json()).toEqual({ ok: true });
  expect(await (await fetch(url("/api/me/apps"))).json()).toEqual([]);
  const refused = await refreshApp(next.refresh_token);
  expect(refused.status).toBe(400);
  expect((await refused.json()).error).toBe("invalid_grant");
  expect((await fetch(url(`/api/me/apps${query}`), { method: "DELETE" })).status).toBe(404);
  expect((await fetch(url("/api/me/apps"), { method: "DELETE" })).status).toBe(400);

  // The owner takes one away from someone else.
  const kid: { id: number } = await (
    await fetch(url("/api/users"), json("POST", { name: "appkid", role: "viewer", password: "long enough" }))
  ).json();
  const theirs = await appGrant("appkid", "long enough");
  expect(await (await fetch(url(`/api/users/${kid.id}/apps`))).json()).toHaveLength(1);
  expect(await (await fetch(url(`/api/users/${kid.id}/apps${query}`), { method: "DELETE" })).json()).toEqual({
    ok: true,
  });
  expect((await refreshApp(theirs.refresh)).status).toBe(400);
  expect((await fetch(url(`/api/users/${kid.id}`), { method: "DELETE" })).status).toBe(200);
});

test("a new password signs the user out: their login sessions and every refresh token, a rename does not", async () => {
  const kid: { id: number } = await (
    await fetch(url("/api/users"), json("POST", { name: "pwkid", role: "viewer", password: "long enough" }))
  ).json();
  const { session, refresh } = await appGrant("pwkid", "long enough");
  const signedIn = async () => {
    const status: { user: unknown } = await (
      await globalThis.fetch(url("/oauth/status"), { headers: { cookie: session } })
    ).json();
    return status.user;
  };
  expect(await signedIn()).toEqual({ name: "pwkid", role: "viewer" });

  // A rename leaves them signed in.
  expect((await fetch(url(`/api/users/${kid.id}`), json("PATCH", { name: "pwkid2" }))).status).toBe(200);
  expect(await signedIn()).toEqual({ name: "pwkid2", role: "viewer" });

  expect((await fetch(url(`/api/users/${kid.id}`), json("PATCH", { password: "another one" }))).status).toBe(200);
  expect(await signedIn()).toBeNull();
  const refused = await refreshApp(refresh);
  expect(refused.status).toBe(400);
  expect((await refused.json()).error).toBe("invalid_grant");
  expect(await (await fetch(url(`/api/users/${kid.id}/apps`))).json()).toEqual([]);
  expect((await fetch(url(`/api/users/${kid.id}`), { method: "DELETE" })).status).toBe(200);
});

test("me/prefs: empty until set, a patch keeps the other keys, the snapshot carries the server default", async () => {
  expect(await (await fetch(url("/api/me/prefs"))).json()).toEqual({});
  expect(await (await fetch(url("/api/me/prefs"), json("PATCH", { sdh: true }))).json()).toEqual({ sdh: true });
  expect(await (await fetch(url("/api/me/prefs"), json("PATCH", { languages: ["nl"] }))).json()).toEqual({
    sdh: true,
    languages: ["nl"],
  });
  expect(await (await fetch(url("/api/me/prefs"), json("PATCH", { ratings: ["imdb", "tmdb"] }))).json()).toEqual({
    sdh: true,
    languages: ["nl"],
    ratings: ["imdb", "tmdb"],
  });
  expect((await fetch(url("/api/me/prefs"), json("PATCH", { sdh: "yes" }))).status).toBe(400);
  expect((await fetch(url("/api/me/prefs"), json("PATCH", { languages: ["eng"] }))).status).toBe(400);
  expect((await fetch(url("/api/me/prefs"), json("PATCH", { ratings: ["metacritic"] }))).status).toBe(400);
  const snap: { sdh: boolean } = await (await fetch(url("/api/status"))).json();
  expect(snap.sdh).toBe(false);
});

test("watch: reports become progress or done, marks cover a season, next follows what is on disk", async () => {
  unwrap(upsertItem(db, { imdbId: "tt0000009", kind: "series", title: "Serial", year: 2019, ids: {} }));
  const season = join(root, "s", "Serial (2019) [imdbid-tt0000009]", "Season 01");
  mkdirSync(season, { recursive: true });
  for (const n of [1, 2, 3]) writeFileSync(join(season, `Serial S01E0${n}.mkv`), "");
  const state = async (): Promise<{
    rows: { key: string; position: number; watched: boolean }[];
    next: unknown;
    hidden: Record<string, string>;
    resume: string[];
  }> => (await fetch(url("/api/watch"))).json();
  expect(await state()).toEqual({ rows: [], next: {}, hidden: {}, resume: [] });

  const put = (path: string, body: unknown) => fetch(url(path), json("PUT", body));
  expect((await put("/api/watch/tt0000009/S01E01", { position: 30, duration: 2400 })).status).toBe(200);
  expect((await state()).rows).toEqual([]);
  await put("/api/watch/tt0000009/S01E01", { position: 600, duration: 2400 });
  expect(await state()).toMatchObject({ rows: [{ key: "S01E01", position: 600, watched: false }], next: {} });
  await put("/api/watch/tt0000009/S01E01", { position: 2300, duration: 2400 });
  expect(await state()).toMatchObject({
    rows: [{ key: "S01E01", position: 0, watched: true }],
    next: { tt0000009: "S01E02" },
    resume: ["tt0000009"],
  });
  await put("/api/watch/tt0000009/S01E02", { watched: true });
  expect((await state()).next).toEqual({ tt0000009: "S01E03" });
  await put("/api/watch/tt0000009", { watched: true, season: 1 });
  expect(await state()).toMatchObject({ rows: [{ key: "S01E01" }, { key: "S01E02" }, { key: "S01E03" }], next: {} });
  await put("/api/watch/tt0000009", { watched: false });
  expect(await state()).toEqual({ rows: [], next: {}, hidden: {}, resume: [] });

  expect((await put("/api/watch/tt0000009", { hidden: true })).status).toBe(200);
  expect((await state()).hidden.tt0000009).toMatch(/^\d{4}-/);
  expect((await put("/api/watch/tt0000009", { hidden: false })).status).toBe(400);

  expect((await put("/api/watch/tt0000009/S1E1", { watched: true })).status).toBe(400);
  expect((await put("/api/watch/tt0000009/S01E01", { position: -1 })).status).toBe(400);
  expect((await put("/api/watch/tt0000009", { watched: true, season: 0 })).status).toBe(400);
});

test("season delete: removes the season's files, leaves the next season, refuses a bad number", async () => {
  unwrap(upsertItem(db, { imdbId: "tt0000010", kind: "series", title: "Pruned", year: 2018, ids: {} }));
  const show = join(root, "s", "Pruned (2018) [imdbid-tt0000010]");
  const s1 = join(show, "Season 01");
  const s2 = join(show, "Season 02");
  mkdirSync(s1, { recursive: true });
  mkdirSync(s2, { recursive: true });
  for (const n of [1, 2]) writeFileSync(join(s1, `Pruned S01E0${n}.mkv`), "");
  writeFileSync(join(s2, "Pruned S02E01.mkv"), "");

  const follow = (body: unknown) => fetch(url("/api/follows"), json("POST", body)).then((r) => r.json());
  const all: Follow = await follow({ imdbId: "tt0000010", scope: "all" });

  const del = (n: string) => fetch(url(`/api/items/tt0000010/seasons/${n}`), { method: "DELETE" });
  expect((await del("x")).status).toBe(400);
  const res = await del("1");
  expect(res.status).toBe(200);
  const body: { removed: string[]; abandoned: number; skipped: number } = await res.json();
  expect(body.removed.toSorted()).toEqual([join(s1, "Pruned S01E01.mkv"), join(s1, "Pruned S01E02.mkv")]);
  expect(body.abandoned).toBe(0);
  expect(body.skipped).toBe(1);
  expect(existsSync(s1)).toBe(false);
  expect(existsSync(join(s2, "Pruned S02E01.mkv"))).toBe(true);
  expect((await del("1")).status).toBe(404);

  expect(await follow({ imdbId: "tt0000010", scope: "all" })).toMatchObject({ id: all.id, skip: [1] });
  const cleared = await fetch(url(`/api/follows/${all.id}`), json("PATCH", { state: "active", skip: [] }));
  expect(await cleared.json()).toMatchObject({ skip: [] });
});

test("playback: a player's event is logged with the title it names, at the level its kind deserves", async () => {
  const lines: [string, string, Record<string, unknown>][] = [];
  configureLog({ sinks: [(level, msg, fields) => lines.push([level, msg, fields])] });
  const post = (body: unknown) => fetch(url("/api/playback/tt0000009/S01E01"), json("POST", body));
  expect((await post({ event: "fallback", source: "direct", code: "ERROR_CODE_TIMEOUT" })).status).toBe(200);
  expect((await post({ event: "first_frame", source: "hls", ms: 900 })).status).toBe(200);
  expect((await post({ event: "boom", source: "direct" })).status).toBe(400);
  expect((await post({ event: "error", source: "direct", message: "x".repeat(301) })).status).toBe(400);
  configureLog({ sinks: [] });
  expect(lines.filter(([, msg]) => msg.startsWith("playback"))).toEqual([
    [
      "warn",
      "playback fallback",
      expect.objectContaining({ imdb: "tt0000009", key: "S01E01", source: "direct", code: "ERROR_CODE_TIMEOUT" }),
    ],
    ["info", "playback first_frame", expect.objectContaining({ source: "hls", ms: 900 })],
  ]);
});

test("a refusal made outside respond logs its reason, whether the guard or OAuth made it", async () => {
  const anon = globalThis.fetch;
  const errs: unknown[] = [];
  configureLog({ sinks: [(_level, msg, fields) => msg === "http" && errs.push(fields.err)], level: "debug" });
  expect((await anon(url("/api/status"))).status).toBe(401);
  const token = await anon(url("/oauth/token"), { method: "POST", body: new URLSearchParams({ grant_type: "bogus" }) });
  expect(token.status).toBe(400);
  configureLog({ sinks: [], level: "info" });
  expect(errs).toEqual(["sign in", expect.stringMatching(/grant/i)]);
});

test("json is gzipped once it is worth it, never for a client that does not ask", async () => {
  a.health({ watching: Array.from({ length: 100 }, (_, i) => `/downloads/folder-${i}`) });
  const res = await fetch(url("/api/status"), { headers: { "accept-encoding": "gzip" } });
  expect(res.headers.get("content-encoding")).toBe("gzip");
  expect(res.headers.get("vary")).toBe("Accept-Encoding");
  const body: { daemon: { watching: string[] } } = await res.json();
  expect(body.daemon.watching).toHaveLength(100);
  const plain = await fetch(url("/api/status"), { headers: { "accept-encoding": "identity" } });
  expect(plain.headers.get("content-encoding")).toBeNull();
  a.health({ watching: [] });
  const small = await fetch(url("/api/status"), { headers: { "accept-encoding": "gzip" } });
  expect(small.headers.get("content-encoding")).toBeNull();
});

test("json carries an etag and an unchanged answer is a 304", async () => {
  const first = await fetch(url("/api/status"));
  const etag = first.headers.get("etag");
  expect(etag).toMatch(/^W\/"/);
  expect(first.headers.get("cache-control")).toBe("private, no-cache");
  const again = await fetch(url("/api/status"), { headers: { "if-none-match": `"x", ${etag}` } });
  expect(again.status).toBe(304);
  expect(again.headers.get("etag")).toBe(etag);
  a.health({ watching: ["/downloads/new"] });
  const changed = await fetch(url("/api/status"), { headers: { "if-none-match": etag ?? "" } });
  expect(changed.status).toBe(200);
  expect(changed.headers.get("etag")).not.toBe(etag);
  a.health({ watching: [] });
});

test("telemetry relayed from the browser has its access tokens masked, gzipped or not", () => {
  const span = `{"http.url":"https://x/media/tt1/S01E03/hls/3.m4s?s=ab&access_token=eyJ.a-b_c&traceparent=00"}`;
  const masked = `{"http.url":"https://x/media/tt1/S01E03/hls/3.m4s?s=ab&access_token=*********&traceparent=00"}`;
  const plain = new TextEncoder().encode(span);
  expect(new TextDecoder().decode(maskTokens(plain, false))).toBe(masked);
  expect(new TextDecoder().decode(Bun.gunzipSync(maskTokens(Bun.gzipSync(plain), true)))).toBe(masked);
});

test("find more peers and add peer are refused for a client that cannot, and a peer that is not ip:port is a 400", async () => {
  unwrap(upsertItem(db, { imdbId: "tt0000009", kind: "movie", title: "Peerless", year: 2022, ids: {} }));
  const j = unwrap(
    insertDownload(db, {
      imdbId: "tt0000009",
      episodeKey: null,
      release: { indexer: "test", title: "Peerless.2022.1080p" },
      client: "builtin",
      clientId: "0".repeat(40),
    }),
  );
  const peer = (addr: string) =>
    fetch(url(`/api/downloads/${j.id}/peers`), { method: "POST", body: JSON.stringify({ addr }) });
  const reannounce = await fetch(url(`/api/downloads/${j.id}/reannounce`), { method: "POST" });
  expect(reannounce.status).toBe(400);
  const refused = await reannounce.json();
  expect(refused).toMatchObject({ error: { code: "client_cannot", params: { client: "builtin" } } });
  expect(refused.error.message).not.toContain("builtin");
  for (const good of ["203.0.113.5:6881", " [2001:db8::1]:6881 "]) {
    const res = await peer(good);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "client_cannot" } });
  }
  for (const bad of ["peer.example:6881", "203.0.113.5", "203.0.113.256:6881", "203.0.113.5:0", "2001:db8::1:6881"]) {
    const res = await peer(bad);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { message: expect.stringContaining("ip:port") } });
  }
  expect((await fetch(url("/api/downloads/4242/reannounce"), { method: "POST" })).status).toBe(404);
});

test("downloads lists the rows the snapshot carries, lean: the title as a card shows it, subtitles counted, no magnet; the detail keeps all of it", async () => {
  unwrap(
    upsertItem(db, {
      imdbId: "tt0000011",
      kind: "movie",
      title: "Listed",
      year: 2021,
      ids: { tmdb: 11 },
      overview: "A long synopsis.",
      cast: ["Someone"],
    }),
  );
  const magnet = "magnet:?xt=urn:btih:" + "1".repeat(40) + "&tr=udp://tracker.example:1337";
  const j = unwrap(
    insertDownload(db, {
      imdbId: "tt0000011",
      episodeKey: null,
      release: { indexer: "test", title: "Listed.2021.1080p.WEB-DL", magnet, infoHash: "1".repeat(40) },
      client: "builtin",
      clientId: "1".repeat(40),
    }),
  );
  unwrap(
    enqueue(
      db,
      { kind: "import", label: "Listed", downloadId: j.id },
      ["/lib/Listed.mkv", "/lib/Listed.extra.mkv"].map((path) => ({
        downloadId: j.id,
        enricher: "subtitles",
        path,
        originalName: path,
        releaseName: "Listed.2021.1080p.WEB-DL",
        imdbId: "tt0000011",
        episodeKey: null,
      })),
    ),
  );
  const res = await fetch(url("/api/downloads"));
  expect(res.status).toBe(200);
  const page: { rows: Record<string, unknown>[]; total: number } = await res.json();
  const snapshot: { downloads: Record<string, unknown>[] } = await (await fetch(url("/api/status"))).json();
  expect(page.rows).toEqual(snapshot.downloads);
  expect(page.total).toBe(page.rows.length);
  const row = page.rows.find((r) => r.id === j.id);
  expect(row).toMatchObject({
    state: "downloading",
    item: { imdbId: "tt0000011", kind: "movie", title: "Listed", year: 2021, cast: ["Someone"] },
    release: { title: "Listed.2021.1080p.WEB-DL", infoHash: "1".repeat(40) },
    quality: { resolution: "1080p" },
    subs: { done: 0, pending: 2, failed: 0 },
  });
  expect(row?.release).not.toHaveProperty("magnet");
  expect(row?.item).not.toHaveProperty("overview");
  expect(row?.item).not.toHaveProperty("ids");

  const detail: Record<string, unknown> = await (await fetch(url(`/api/downloads/${j.id}`))).json();
  expect(detail).toMatchObject({
    item: { overview: "A long synopsis.", cast: ["Someone"], ids: { tmdb: 11 } },
    release: { magnet },
    subs: [
      { enricher: "subtitles", state: "pending" },
      { enricher: "subtitles", state: "pending" },
    ],
    events: expect.any(Array),
  });
});

test("downloads page with limit and offset out of a total, and take a state however old", async () => {
  const all: { rows: { id: number }[]; total: number } = await (await fetch(url("/api/downloads?limit=500"))).json();
  expect(all.total).toBeGreaterThanOrEqual(2);
  const first: { rows: { id: number }[]; total: number } = await (await fetch(url("/api/downloads?limit=1"))).json();
  const second: { rows: { id: number }[]; total: number } = await (
    await fetch(url("/api/downloads?limit=1&offset=1"))
  ).json();
  expect(first).toEqual({ rows: all.rows.slice(0, 1), total: all.total });
  expect(second).toEqual({ rows: all.rows.slice(1, 2), total: all.total });
  const downloading: { rows: { state: string }[] } = await (
    await fetch(url("/api/downloads?state=downloading"))
  ).json();
  expect(downloading.rows.length).toBeGreaterThan(0);
  expect(downloading.rows.every((r) => r.state === "downloading")).toBe(true);
  const done: { rows: unknown[]; total: number } = await (await fetch(url("/api/downloads?state=done"))).json();
  expect(done).toEqual({ rows: [], total: 0 });
  for (const bad of ["limit=0", "limit=501", "offset=-1", "state=lost"])
    expect((await fetch(url(`/api/downloads?${bad}`))).status, bad).toBe(400);
});

test("library pages by folder name, each title as a card shows it, with who is in it and who directed it", async () => {
  const titles = ["Alpha", "Bravo", "Charlie"].map((title, i) => ({
    imdbId: `tt000010${i}` as const,
    title,
    folder: join(root, "m", `${title} (2020) [imdbid-tt000010${i}]`),
  }));
  for (const t of titles) {
    unwrap(
      upsertItem(db, {
        imdbId: t.imdbId,
        kind: "movie",
        title: t.title,
        year: 2020,
        ids: {},
        overview: "Told at length.",
        cast: ["Someone"],
        directors: ["Somebody Else"],
        ratings: { imdb: 7 },
      }),
    );
    mkdirSync(t.folder, { recursive: true });
  }
  type Page = { rows: { imdbId: string; item?: Record<string, unknown> }[]; total: number };
  const listed = async (q: string): Promise<Page> => (await fetch(url(`/api/library${q}`))).json();
  const all = await listed("");
  const ours = all.rows.filter((r) => titles.some((t) => t.imdbId === r.imdbId));
  expect(ours.map((r) => r.item?.title)).toEqual(["Alpha", "Bravo", "Charlie"]);
  expect(ours[0]?.item).toEqual({
    imdbId: "tt0000100",
    kind: "movie",
    title: "Alpha",
    year: 2020,
    ratings: { imdb: 7 },
    cast: ["Someone"],
    directors: ["Somebody Else"],
  });
  const at = all.rows.findIndex((r) => r.imdbId === "tt0000100");
  const two = await listed(`?limit=2&offset=${at}`);
  expect(two).toEqual({ rows: all.rows.slice(at, at + 2), total: all.total });
  expect((await listed(`?offset=${all.total}`)).rows).toEqual([]);
  expect((await fetch(url("/api/library?limit=501"))).status).toBe(400);
  for (const t of titles) rmSync(t.folder, { recursive: true });
});

test("a tool call or API request slower than the idle timeout still gets its answer", async () => {
  // Bun's default is 10 s and its timer ticks every few seconds; one second
  // keeps the test short and the mechanism the same.
  const strict = Bun.serve({ port: 0, idleTimeout: 1, routes: a.routes, fetch: a.fallback });
  const at = (p: string) => `http://127.0.0.1:${strict.port}${p}`;
  const { access } = await appGrant("owner", "correct horse", at);
  const session = await ownerTokenWith(at(""), "library:read");
  const [searched, called] = await Promise.all([
    globalThis.fetch(at("/api/search?q=slow-api"), { headers: { authorization: `Bearer ${session}` } }),
    globalThis.fetch(at("/mcp"), {
      method: "POST",
      headers: {
        authorization: `Bearer ${access}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_titles", arguments: { q: "slow-mcp" } },
      }),
    }),
  ]);
  expect(searched.status).toBe(200);
  expect(called.status).toBe(200);
  expect(await called.text()).toContain('"result"');
  void strict.stop(true);
}, 40_000);
