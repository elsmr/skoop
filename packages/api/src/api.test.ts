import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { brotliCompressSync } from "node:zlib";
import { join } from "node:path";
import {
  boot,
  cliSecret,
  ffprobe,
  images,
  openDb,
  parseConfig,
  signingKey,
  trickplayPaths,
  upsertItem,
} from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import * as v from "valibot";
import { api } from "./api";
import { ownerToken } from "./fixtures/login";
import type { CastState } from "./types";

// A real pipeline over an empty in-memory db and empty library roots, no
// clients configured: enough to exercise routing, validation and joins.
const root = mkdtempSync(join(tmpdir(), "skoop-api-"));
// Only the essential enricher: these tests watch the keyframe index land.
const config = unwrap(
  parseConfig({
    library: { movies: join(root, "m"), shows: join(root, "s") },
    enrich: { skips: { enabled: false }, subtitle_timing: { enabled: false } },
  }),
);
const db = unwrap(openDb(":memory:"));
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
const pictures = images(join(root, "images"), { cache_mb: 64 }, () => {}, null);
const a = api({ pl, db, config, web, images: pictures, log: () => {}, auth });
const server = Bun.serve({ port: 0, routes: a.routes, websocket: a.websocket, fetch: a.fallback });
const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;
const bearer = await ownerToken(
  `http://127.0.0.1:${server.port}`,
  a.setupToken() ?? "",
  "library:read media:read account watch jobs:write follows:write library:write settings:read settings:write users:read users:write",
);
// Every API call below is made as the owner; the token is in the header
// where fetch can put it and in the query where a media element would.
const fetch = (input: string, init: RequestInit = {}) =>
  globalThis.fetch(input, { ...init, headers: { authorization: `Bearer ${bearer}`, ...init.headers } });
afterAll(() => {
  a.close();
  server.stop(true);
});

test("status joins daemon health, follows and jobs", async () => {
  a.health({ watching: ["/dl"] });
  const res = await fetch(url("/api/status"));
  expect(res.status).toBe(200);
  const health = await (await fetch(url("/health"))).json();
  expect(health).toMatchObject({ pid: process.pid, hooks: 0, watching: ["/dl"] });
  expect(await res.json()).toEqual({
    daemon: health,
    seedRatio: expect.any(Number),
    follows: [],
    jobs: [],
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
  expect((await fetch(url("/images/posters/tt1-00000000.avif"))).status).toBe(404);
  expect((await fetch(url("/images/posters/tt1-00000000.avif.tmp"))).status).toBe(404);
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
  const post = await fetch(url("/api/jobs"), { method: "POST", body: JSON.stringify({ imdbId: "nope" }) });
  expect(post.status).toBe(400);
});

test("unknown ids are 404", async () => {
  expect((await fetch(url("/api/jobs/42"))).status).toBe(404);
  expect((await fetch(url("/api/follows/42"), { method: "DELETE" })).status).toBe(404);
  expect((await fetch(url("/api/jobs/abc"))).status).toBe(400);
});

test("library lists nothing for empty roots", async () => {
  expect(await (await fetch(url("/api/library"))).json()).toEqual([]);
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
    expect(await (await fetch(url("/api/items/tt0000002/index/movie"), { method: "POST" })).json()).toEqual({
      queued: 0,
    });

    // `skoop enrich <dir>` through the daemon: a settled row is left alone
    // (no run), forced it runs again under a manual run named for the folder.
    const post = (body: unknown) =>
      fetch(url("/api/enrich"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post({ dir: "/etc" })).status).toBe(400);
    expect((await post({ dir: folder, only: ["trickplay"] })).status).toBe(400);
    expect(await (await post({ dir: folder })).json()).toEqual({ queued: 0, skipped: [] });
    const forced = await (await post({ dir: folder, force: true })).json();
    expect(forced).toMatchObject({ queued: 1, skipped: [], run: { kind: "manual", label: "m/Film (2021)", total: 1 } });
    expect(await indexed()).toBeDefined();

    const playlist = await fetch(url("/media/tt0000002/movie/hls/index.m3u8?s=a"));
    expect(playlist.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    expect(playlist.headers.get("access-control-allow-origin")).toBe("*");
    // The tail closes at the probed duration, which includes the audio's last frame.
    // Older ffmpeg (4.x) puts keyframes 5 ms late, so 6 s runs read 6.005.
    const lines = (await playlist.text()).split("\n").map((l) => l.replace(/^#EXTINF:6\.00\d,$/, "#EXTINF:6.000,"));
    expect(lines[10]).toMatch(/^#EXTINF:(1\.9|2\.0)\d\d,$/);
    expect(lines.toSpliced(10, 1)).toEqual([
      "#EXTM3U",
      "#EXT-X-VERSION:7",
      "#EXT-X-TARGETDURATION:6",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      "#EXT-X-INDEPENDENT-SEGMENTS",
      '#EXT-X-MAP:URI="init.mp4?s=a"',
      "#EXTINF:6.000,",
      "0.m4s?s=a",
      "#EXTINF:6.000,",
      "1.m4s?s=a",
      "2.m4s?s=a",
      "#EXT-X-ENDLIST",
      "",
    ]);
    const init = await fetch(url("/media/tt0000002/movie/hls/init.mp4?s=a"));
    expect(init.headers.get("content-type")).toBe("video/mp4");
    expect(new TextDecoder("latin1").decode(await init.bytes()).slice(4, 8)).toBe("ftyp");
    const seg = await fetch(url("/media/tt0000002/movie/hls/2.m4s?s=a&aac"));
    expect(seg.status).toBe(200);
    expect(new TextDecoder("latin1").decode(await seg.bytes()).slice(4, 8)).toBe("moof");
    expect((await fetch(url("/media/tt0000002/movie/hls/3.m4s?s=a"))).status).toBe(404);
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
    const subs = await (await fetch(url("/media/tt0000002/movie/hls/subs/s0/index.m3u8?s=a"))).text();
    expect(subs.split("\n").filter((l) => l.endsWith(".vtt?s=a"))).toEqual(["0.vtt?s=a", "1.vtt?s=a", "2.vtt?s=a"]);
    const vtt1 = await (await fetch(url("/media/tt0000002/movie/hls/subs/s0/1.vtt?s=a"))).text();
    expect(vtt1).toMatch(
      /^WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:\d+,LOCAL:00:00:00.000\n\n00:00:07.000 --> 00:00:08.000\nHi\n$/,
    );
    const vtt2 = await (await fetch(url("/media/tt0000002/movie/hls/subs/s0/2.vtt?s=a"))).text();
    expect(vtt2).toContain("Bye");
    expect(vtt2).not.toContain("Hi");
  },
);

test("events is an SSE stream that receives published snapshots", async () => {
  const res = await fetch(url("/events"));
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  const reader = res.body?.getReader();
  if (!reader) return expect.unreachable("no body");
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  expect(await read()).toContain(": connected");
  a.publish();
  const chunk = await read();
  expect(chunk).toContain("event: status");
  expect(chunk).toContain('"jobs":[]');
  await reader.cancel();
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

const json = (method: string, body: unknown) => ({
  method,
  headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
  body: JSON.stringify(body),
});

test("candidates with no indexers says so; a web-managed one takes part at once", async () => {
  upsertItem(db, { imdbId: "tt0000009", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} })._unsafeUnwrap();
  const before: { candidates: unknown[]; outcomes: unknown[]; reason?: string } = await (
    await fetch(url("/api/items/tt0000009/candidates"))
  ).json();
  expect(before).toMatchObject({ candidates: [], outcomes: [], reason: "no indexers configured" });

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

test("downloads: an unreachable client is refused, not saved", async () => {
  const initial = await (await fetch(url("/api/settings/downloads"))).json();
  expect(initial).toEqual({ source: "builtin" });
  const res = await fetch(
    url("/api/settings/downloads"),
    json("PUT", { kind: "transmission", url: "http://127.0.0.1:1" }),
  );
  expect(res.status).toBe(400);
  expect(await (await fetch(url("/api/settings/downloads"))).json()).toEqual({ source: "builtin" });
  expect(await (await fetch(url("/api/settings/downloads"), { method: "DELETE" })).json()).toEqual({
    source: "builtin",
  });
});

test("health lists the instance and local checks; ?remote adds the services", async () => {
  type Report = { instance: { pid: number; version: string }; checks: { name: string; group?: string }[] };
  const h: Report = await (await fetch(url("/api/health"))).json();
  expect(h.instance.pid).toBe(process.pid);
  expect(h.checks.map((c) => c.name)).toEqual(expect.arrayContaining(["config", "db", "movies", "indexers"]));
  expect(h.checks.map((c) => c.name)).not.toContain("cinemeta");
  const r: Report = await (await fetch(url("/api/health?remote"))).json();
  expect(r.checks.map((c) => c.name)).toContain("cinemeta");
});

test("users: create, change role, keep the last owner, delete", async () => {
  const list: { id: number; name: string; role: string; createdAt: string }[] = await (
    await fetch(url("/api/users"))
  ).json();
  expect(list).toEqual([{ id: expect.any(Number), name: "owner", role: "owner", createdAt: expect.any(String) }]);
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
  unwrap(upsertItem(db, { imdbId: "tt0000009", kind: "show", title: "Serial", year: 2019, ids: {} }));
  const season = join(root, "s", "Serial (2019) [imdbid-tt0000009]", "Season 01");
  mkdirSync(season, { recursive: true });
  for (const n of [1, 2, 3]) writeFileSync(join(season, `Serial S01E0${n}.mkv`), "");
  const state = async (): Promise<{
    rows: { key: string; position: number; watched: boolean }[];
    next: unknown;
    hidden: Record<string, string>;
  }> => (await fetch(url("/api/watch"))).json();
  expect(await state()).toEqual({ rows: [], next: {}, hidden: {} });

  const put = (path: string, body: unknown) => fetch(url(path), json("PUT", body));
  expect((await put("/api/watch/tt0000009/S01E01", { position: 30, duration: 2400 })).status).toBe(200);
  expect((await state()).rows).toEqual([]);
  await put("/api/watch/tt0000009/S01E01", { position: 600, duration: 2400 });
  expect(await state()).toMatchObject({ rows: [{ key: "S01E01", position: 600, watched: false }], next: {} });
  await put("/api/watch/tt0000009/S01E01", { position: 2300, duration: 2400 });
  expect(await state()).toMatchObject({
    rows: [{ key: "S01E01", position: 0, watched: true }],
    next: { tt0000009: "S01E02" },
  });
  await put("/api/watch/tt0000009/S01E02", { watched: true });
  expect((await state()).next).toEqual({ tt0000009: "S01E03" });
  await put("/api/watch/tt0000009", { watched: true, season: 1 });
  expect(await state()).toMatchObject({ rows: [{ key: "S01E01" }, { key: "S01E02" }, { key: "S01E03" }], next: {} });
  await put("/api/watch/tt0000009", { watched: false });
  expect(await state()).toEqual({ rows: [], next: {}, hidden: {} });

  expect((await put("/api/watch/tt0000009", { hidden: true })).status).toBe(200);
  expect((await state()).hidden.tt0000009).toMatch(/^\d{4}-/);
  expect((await put("/api/watch/tt0000009", { hidden: false })).status).toBe(400);

  expect((await put("/api/watch/tt0000009/S1E1", { watched: true })).status).toBe(400);
  expect((await put("/api/watch/tt0000009/S01E01", { position: -1 })).status).toBe(400);
  expect((await put("/api/watch/tt0000009", { watched: true, season: 0 })).status).toBe(400);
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

test("ws/player: a TV that says hello is a cast device and a session until it hangs up", async () => {
  expect((await globalThis.fetch(url("/ws/player"))).status).toBe(401);
  const events = (await fetch(url("/events"))).body?.getReader();
  if (!events) return expect.unreachable("no body");
  const decoder = new TextDecoder();
  const cast = async (when: (s: CastState) => boolean): Promise<CastState> => {
    const chunk = decoder.decode((await events.read()).value);
    const seen = chunk
      .split("\n\n")
      .filter((e) => e.startsWith("event: cast\n"))
      .map((e): CastState => JSON.parse(e.slice(e.indexOf("data: ") + 6)))
      .filter(when);
    const last = seen.at(-1);
    return last ?? cast(when);
  };
  const ws = new WebSocket(url("/ws/player").replace(/^http/, "ws"), {
    // @ts-expect-error Bun's WebSocket takes headers; the DOM lib's signature is the one tsc sees.
    headers: { authorization: `Bearer ${bearer}` },
  });
  const inbox: Record<string, unknown>[] = [];
  const waiting: ((f: Record<string, unknown>) => void)[] = [];
  ws.addEventListener("message", (e) => {
    const f: Record<string, unknown> = JSON.parse(String(e.data));
    const w = waiting.shift();
    if (w) w(f);
    else inbox.push(f);
  });
  const next = (): Promise<Record<string, unknown>> => {
    const f = inbox.shift();
    return f ? Promise.resolve(f) : new Promise((r) => waiting.push(r));
  };
  const say = (body: unknown) => ws.send(JSON.stringify(body));
  const report = (requestId: unknown, status: Record<string, unknown>) =>
    say({ type: "MEDIA_STATUS", requestId, status: [{ currentTime: 0, ...status }] });
  await new Promise((r) => ws.addEventListener("open", r));

  // Chromecasts on the LAN the daemon happens to find are not this test's.
  const caps = { codecs: ["hevc", "eac3"], hdr: true };
  const ours = (s: CastState) => s.devices.filter((d) => d.name === "Living room");
  say({ type: "hello", name: "Living room", model: "Streamer", caps });
  const hello = await cast((s) => ours(s).length > 0);
  const id = ours(hello)[0]?.id ?? "";
  expect(ours(hello)).toEqual([{ id, name: "Living room", model: "Streamer", caps }]);
  expect(hello.sessions).toMatchObject([{ device: id, state: "idle", path: "" }]);

  // What the TV plays on its own is a session the page can see and drive.
  const file = url("/media/tt0000001/movie/file");
  report(0, { mediaSessionId: 1, playerState: "PLAYING", currentTime: 12, media: { contentId: file, duration: 100 } });
  expect((await cast((s) => s.sessions[0]?.state === "playing")).sessions).toMatchObject([
    { device: id, state: "playing", time: 12, duration: 100, path: "/media/tt0000001/movie/file" },
  ]);
  const pausing = next();
  const paused = fetch(url(`/api/cast/${id}`), json("POST", { type: "pause" }));
  const pause = await pausing;
  expect(pause).toMatchObject({ type: "PAUSE", mediaSessionId: 1 });
  report(pause.requestId, { mediaSessionId: 1, playerState: "PAUSED", currentTime: 12 });
  expect((await (await paused).json()).sessions).toMatchObject([{ device: id, state: "paused" }]);

  // A cast from the page: the LOAD names this daemon at the address the TV
  // came through, with a token minted for that address.
  const loading = next();
  const path = `/media/tt0000001/movie/hls/master.m3u8?s=abc&access_token=${bearer}`;
  const loaded = fetch(url(`/api/cast/${id}/load`), json("POST", { path, title: "Clip" }));
  const load = await loading;
  expect(load).toMatchObject({
    type: "LOAD",
    autoplay: true,
    media: { contentType: "application/x-mpegURL", metadata: { title: "Clip" } },
  });
  const u = new URL(v.parse(v.object({ media: v.object({ contentId: v.string() }) }), load).media.contentId);
  expect(u.origin).toBe(url(""));
  expect(u.pathname).toBe("/media/tt0000001/movie/hls/master.m3u8");
  const token = u.searchParams.get("access_token") ?? "";
  expect(token).not.toBe(bearer);
  expect((await globalThis.fetch(url(`/media/tt0000001/movie/trickplay/0?access_token=${token}`))).status).toBe(200);
  report(load.requestId, { mediaSessionId: 2, playerState: "BUFFERING", media: { contentId: u.href } });
  expect(await (await loaded).json()).toMatchObject({ device: id, state: "buffering", path: u.pathname + u.search });

  ws.close();
  expect((await cast((s) => ours(s).length === 0)).sessions).toEqual([]);
  await events.cancel();
});
