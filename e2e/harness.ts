import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { torrentFor } from "@skoop/core/test";
import { RqbitSession } from "rqbit-napi";

export const ROOT = resolve(import.meta.dir, "..");

const today = Temporal.Now.plainDateISO("UTC");
const daysAgo = (n: number) => `${today.subtract({ days: n }).toString()}T00:00:00.000Z`;

// The catalogue the fake Cinemeta knows: invented titles, ids below any real
// IMDb id. Posters and backgrounds point at an allow-listed host the fake answers for.
const poster = (id: string) => `https://images.metahub.space/poster/medium/${id}/img`;
const background = (id: string) => `https://images.metahub.space/background/medium/${id}/img`;
export const MOVIE = {
  imdb_id: "tt0000001",
  type: "movie",
  name: "Harbor Lights",
  year: "2017",
  runtime: "95 min",
  released: "2017-03-10T00:00:00.000Z",
  imdbRating: "7.4",
  genres: ["Drama"],
  poster: poster("tt0000001"),
  background: background("tt0000001"),
};
export const SHOW = {
  imdb_id: "tt0000002",
  type: "series",
  name: "Quiet Signal",
  year: "2021–",
  runtime: "45 min",
  status: "Continuing",
  imdbRating: "8.1",
  genres: ["Drama"],
  poster: poster("tt0000002"),
  background: background("tt0000002"),
  videos: [
    { season: 1, episode: 1, name: "Pilot", released: daysAgo(400) },
    { season: 1, episode: 2, name: "Static", released: daysAgo(393) },
    { season: 1, episode: 3, name: "Carrier", released: daysAgo(2) },
    { season: 1, episode: 4, name: "Silence", released: daysAgo(-5) },
  ],
};
// Same title, different years: ambiguous without a year.
export const TWINS = [
  { imdb_id: "tt0000003", type: "movie", name: "Northern Lights", year: "2010", runtime: "90 min" },
  { imdb_id: "tt0000004", type: "movie", name: "Northern Lights", year: "2019", runtime: "100 min" },
];
// The rest of the dev library (e2e/dev.ts decides which are downloaded, stalled,
// followed or left for Add to find; AGENTS.md has the table). No test names these.
export const EXTRAS = [
  {
    imdb_id: "tt0000005",
    type: "movie",
    name: "The Cartographer's Daughter",
    year: "2009",
    runtime: "112 min",
    imdbRating: "6.9",
    genres: ["Adventure"],
  },
  {
    imdb_id: "tt0000006",
    type: "movie",
    name: "Paper Moons",
    year: "2022",
    runtime: "88 min",
    imdbRating: "7.8",
    genres: ["Comedy", "Romance"],
  },
  {
    imdb_id: "tt0000007",
    type: "movie",
    name: "Sixteen Below",
    year: "2014",
    runtime: "104 min",
    imdbRating: "6.2",
    genres: ["Thriller"],
  },
  {
    imdb_id: "tt0000008",
    type: "movie",
    name: "Last Train to Vellmar",
    year: "1998",
    runtime: "131 min",
    imdbRating: "8.4",
    genres: ["Drama", "Mystery"],
  },
  {
    imdb_id: "tt0000009",
    type: "movie",
    name: "Orbital Decay",
    year: "2020",
    runtime: "97 min",
    imdbRating: "5.8",
    genres: ["Sci-Fi"],
  },
  {
    imdb_id: "tt0000010",
    type: "movie",
    name: "A Winter in Halden",
    year: "2005",
    runtime: "119 min",
    imdbRating: "7.1",
    genres: ["Drama"],
  },
  {
    imdb_id: "tt0000011",
    type: "series",
    name: "Bramble Street",
    year: "2018–2021",
    runtime: "30 min",
    status: "Ended",
    imdbRating: "7.6",
    genres: ["Comedy"],
    videos: [1, 2].flatMap((s) =>
      [1, 2, 3, 4, 5, 6].map((e) => ({
        season: s,
        episode: e,
        name: `Episode ${e}`,
        released: daysAgo(1200 - s * 365 - e * 7),
      })),
    ),
  },
  {
    imdb_id: "tt0000012",
    type: "series",
    name: "The Long Meridian",
    year: "2023–",
    runtime: "45 min",
    status: "Continuing",
    imdbRating: "8.9",
    genres: ["Drama", "History"],
    videos: [1, 2, 3, 4].map((e) => ({
      season: 1,
      episode: e,
      name: `Chapter ${e}`,
      released: daysAgo(e === 4 ? -3 : 30 - e * 7),
    })),
  },
].map((m) => ({ ...m, poster: poster(m.imdb_id) }));
const CATALOGUE = [MOVIE, SHOW, ...TWINS, ...EXTRAS];

// A flat colour per title, 2:3 like a poster or 16:9 like a background; the daemon encodes it.
const posterPng = (() => {
  const cache = new Map<string, Promise<Buffer>>();
  return (id: string, size = "300x450") => {
    const hue = (Number(id.slice(2)) * 47) % 360;
    const hex = [0, 8, 4]
      .map((n) => {
        const k = (n + hue / 30) % 12;
        return Math.round(255 * (0.45 - 0.225 * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
          .toString(16)
          .padStart(2, "0");
      })
      .join("");
    const png =
      cache.get(id + size) ??
      Bun.$`ffmpeg -v error -f lavfi -i color=c=0x${hex}:s=${size} -frames:v 1 -f image2 -c:v png pipe:1`
        .quiet()
        .then((r) => r.stdout);
    cache.set(id + size, png);
    return png;
  };
})();

export type FakeRelease = {
  title: string;
  infoHash: string;
  magnet?: string;
  url?: string;
  // What the indexer claims, not what the seeder has: the bitrate gate
  // judges size/runtime, the engine downloads whatever the torrent holds.
  sizeBytes: number;
};

const rss = (releases: FakeRelease[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel>${releases
    .map(
      (r) =>
        `<item><title>${r.title}</title><guid>${r.infoHash}</guid>` +
        (r.url ? `<enclosure url="${r.url}" length="${r.sizeBytes}" type="application/x-bittorrent"/>` : "") +
        `<torznab:attr name="size" value="${r.sizeBytes}"/><torznab:attr name="seeders" value="50"/>` +
        `<torznab:attr name="infohash" value="${r.infoHash}"/>` +
        (r.magnet ? `<torznab:attr name="magneturl" value="${r.magnet}"/>` : "") +
        `</item>`,
    )
    .join("")}</channel></rss>`;

const json = (body: unknown) => Response.json(body);

// One server plays every upstream. Requests arrive through the
// SKOOP_E2E_UPSTREAM rewrite in adapters/http.ts (leading /<host>/) or
// directly (torrent files fetched by the engine).
export const fakes = () => {
  const releases: FakeRelease[] = [];
  const torrents = new Map<string, Uint8Array>();
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const u = new URL(req.url);
      const segs = u.pathname.split("/").filter(Boolean);
      if (segs[0]?.includes(".")) segs.shift();
      const [head, ...rest] = segs;
      if (head === "catalog") {
        const [type, , file = ""] = rest;
        const q = decodeURIComponent(file.replace(/^search=/, "").replace(/\.json$/, "")).toLowerCase();
        return json({ metas: CATALOGUE.filter((m) => m.type === type && m.name.toLowerCase().includes(q)) });
      }
      if (head === "meta") {
        const [type, file = ""] = rest;
        const id = file.replace(/\.json$/, "");
        return json({ meta: CATALOGUE.find((m) => m.type === type && m.imdb_id === id) ?? null });
      }
      if (head === "torznab") {
        const body = u.searchParams.get("t") === "caps" ? "<caps/>" : rss(releases);
        return new Response(body, { headers: { "content-type": "application/xml" } });
      }
      if (head === "torrents") {
        const bytes = torrents.get(rest[0] ?? "");
        return bytes ? new Response(Buffer.from(bytes)) : new Response("no such torrent", { status: 404 });
      }
      if (head === "poster" || head === "background") {
        return posterPng(rest[1] ?? "", head === "poster" ? "300x450" : "1280x720").then(
          (png) => new Response(Buffer.from(png), { headers: { "content-type": "image/png" } }),
        );
      }
      return new Response(`fake: no route for ${u.pathname}`, { status: 404 });
    },
  });
  const url = `http://127.0.0.1:${server.port}`;
  // A torrent no peer has: stays at 0% for as long as a test needs.
  const stalled = (title: string): FakeRelease => {
    const { bytes, infoHash } = torrentFor(`${title}.mkv`, new Uint8Array(1_000_000));
    torrents.set(infoHash, bytes);
    return { title, infoHash, url: `${url}/torrents/${infoHash}`, sizeBytes: 3_000_000_000 };
  };
  // E04 airs: what a follow waits for between two checks.
  const air = () => {
    const e4 = SHOW.videos[3];
    if (e4) e4.released = daysAgo(1);
  };
  return { url, releases, stalled, air, stop: () => server.stop(true) };
};

// Two seconds of test pattern: small, but a real Matroska for probe and playback.
const sampleVideo = async (dir: string) => {
  const out = join(dir, "sample.mkv");
  const args = [
    "-f lavfi -i testsrc=duration=2:size=320x240:rate=25",
    "-f lavfi -i sine=frequency=440:duration=2",
    "-c:v libx264 -pix_fmt yuv420p -c:a aac -shortest",
  ].flatMap((s) => s.split(" "));
  await Bun.$`ffmpeg -v error -y ${args} ${out}`.quiet();
  return Bun.file(out).bytes();
};

export const seeder = async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-e2e-seed-"));
  const sample = await sampleVideo(dir);
  const port = 40_000 + Math.floor(Math.random() * 20_000);
  const session = await RqbitSession.create(dir, { disableDht: true, enableUpnp: false, listenPort: port });
  const seed = async (title: string): Promise<FakeRelease> => {
    const name = `${title}.mkv`;
    await writeFile(join(dir, name), sample);
    const { bytes, infoHash } = torrentFor(name, sample);
    await session.waitUntilInitialized(await session.addTorrentBuffer(Buffer.from(bytes), { overwrite: true }));
    return {
      title,
      infoHash,
      magnet: `magnet:?xt=urn:btih:${infoHash}&x.pe=127.0.0.1:${port}`,
      sizeBytes: 3_000_000_000,
    };
  };
  return { seed, sample, stop: () => session.stop() };
};

const freePort = () => {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = s.port ?? 0;
  s.stop(true);
  return port;
};

export type Home = {
  dir: string;
  movies: string;
  shows: string;
  downloads: string;
  listen: string;
  env: Record<string, string>;
};

// A throwaway SKOOP_HOME wired to the fakes and the in-process engine.
// `origins`: extra addresses the daemon accepts requests for (the HMR server).
export const home = async (fake: string, origins: string[] = []): Promise<Home> => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-e2e-home-"));
  const movies = join(dir, "Movies");
  const shows = join(dir, "Shows");
  const downloads = join(dir, "downloads");
  await Promise.all([movies, shows, downloads].map((d) => mkdir(d)));
  const listen = `127.0.0.1:${freePort()}`;
  await writeFile(
    join(dir, "config.toml"),
    [
      "[library]",
      `movies = ${JSON.stringify(movies)}`,
      `shows = ${JSON.stringify(shows)}`,
      "[handoff]",
      'strategy = "hardlink"',
      "seed_ratio = 0",
      "[quality]",
      'profile = "hd"',
      "[disk]",
      "min_free_gb = 0",
      "[metadata]",
      'order = ["cinemeta"]',
      "[indexers.torznab.fake]",
      'url = "http://torznab.fake/torznab"',
      'api_key = "x"',
      "[clients.builtin]",
      `download_dir = ${JSON.stringify(downloads)}`,
      "[daemon]",
      `listen = "${listen}"`,
      // 10.0.2.2 is the Android emulator's name for this loopback: the TV app under `dev:stack`.
      ...(origins.length
        ? [`origins = ${JSON.stringify([`http://${listen}`, `http://10.0.2.2:${listen.split(":")[1]}`, ...origins])}`]
        : []),
      "",
    ].join("\n"),
  );
  return { dir, movies, shows, downloads, listen, env: { SKOOP_HOME: dir, SKOOP_E2E_UPSTREAM: fake, NO_COLOR: "1" } };
};

// The binary under test: `bun run e2e` builds it first. SKOOP_BIN overrides
// (a path, or a command such as "bun packages/cli/src/main.ts"); it must not
// reach the daemon, which reads every other SKOOP_* variable as config.
const DIST = join(ROOT, "packages/cli/dist/skoop");
const { SKOOP_BIN, ...inherited } = process.env;
const BIN = SKOOP_BIN ? SKOOP_BIN.split(" ") : [DIST];
if (!existsSync(BIN[0] ?? "") && Bun.which(BIN[0] ?? "") === null) {
  console.error(`${BIN[0]}: not found; run \`bun run build\` or set SKOOP_BIN`);
  process.exit(1);
}

export type Run = { code: number; stdout: string; stderr: string; json: <T = unknown>() => T };

// stdin is /dev/null: the CLI must never wait for a prompt.
export const skoop = async (h: Home, ...args: string[]): Promise<Run> => {
  const p = Bun.spawn([...BIN, ...args], {
    env: { ...inherited, ...h.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
};

// Polls until `fn` yields a value; resolves undefined on timeout so the
// caller's expect() reports what was last seen.
export const until = async <T>(fn: () => Promise<T | undefined>, ms = 30_000, every = 250): Promise<T | undefined> => {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined || Date.now() > deadline) return v;
    await Bun.sleep(every);
  }
};

// `bin`: what runs the daemon when not the binary under test (dev mode).
// A TV app on /ws/player, as the Android one behaves: says hello, takes the
// media channel's commands and answers each with a MEDIA_STATUS, and moves
// the clock while it plays. Nothing is fetched; the remote is what it is for.
// The daemon under `bun --watch` restarts on edits, so it comes back on its own.
export const tv = (d: { url: string; bearer: () => string }, name = "Living room") => {
  type Status = { mediaSessionId: number; playerState: string; currentTime: number; contentId?: string };
  const state: { s?: Status; since: number; ws?: WebSocket; closed: boolean } = { since: Date.now(), closed: false };
  const now = (): Status | undefined =>
    state.s && state.s.playerState === "PLAYING"
      ? { ...state.s, currentTime: state.s.currentTime + (Date.now() - state.since) / 1000 }
      : state.s;
  const set = (s: Status | undefined) => {
    state.s = s;
    state.since = Date.now();
  };
  const report = (requestId: unknown, s: Status | undefined, idleReason?: string) =>
    state.ws?.send(
      JSON.stringify({
        type: "MEDIA_STATUS",
        requestId,
        status: s
          ? [{ ...s, media: s.contentId ? { contentId: s.contentId, duration: 7200 } : undefined, idleReason }]
          : [],
      }),
    );
  const receive = (m: Record<string, unknown>) => {
    const s = now();
    const id = (s?.mediaSessionId ?? 0) + 1;
    if (m.type === "LOAD") {
      const media = typeof m.media === "object" && m.media !== null ? { ...m.media } : {};
      const contentId = typeof media.contentId === "string" ? media.contentId : "";
      set({ mediaSessionId: id, playerState: "BUFFERING", currentTime: Number(m.currentTime ?? 0), contentId });
      report(m.requestId, state.s);
      setTimeout(() => {
        if (state.s?.mediaSessionId !== id) return;
        set({ ...state.s, playerState: "PLAYING" });
        report(undefined, state.s);
      }, 1_500);
    } else if (m.type === "PLAY" || m.type === "PAUSE") {
      if (s) set({ ...s, playerState: m.type === "PLAY" ? "PLAYING" : "PAUSED" });
      report(m.requestId, state.s);
    } else if (m.type === "SEEK") {
      if (s) set({ ...s, currentTime: Number(m.currentTime ?? 0) });
      report(m.requestId, state.s);
    } else if (m.type === "STOP") {
      report(m.requestId, s && { ...s, playerState: "IDLE", currentTime: 0, contentId: undefined }, "CANCELLED");
      set(undefined);
    } else if (m.type === "GET_STATUS") report(m.requestId, s);
  };
  const connect = () => {
    if (state.closed) return;
    const ws = new WebSocket(`${d.url.replace(/^http/, "ws")}/ws/player`, {
      // @ts-expect-error Bun's WebSocket takes headers; the DOM lib's signature is the one tsc sees.
      headers: { authorization: `Bearer ${d.bearer()}` },
    });
    state.ws = ws;
    // The daemon drops a socket silent for a minute; the real app's status reports keep it talking.
    const heartbeat = setInterval(() => report(undefined, now()), 20_000);
    ws.addEventListener("open", () =>
      ws.send(JSON.stringify({ type: "hello", name, model: "Fake TV", caps: { codecs: ["h264", "aac"], hdr: false } })),
    );
    ws.addEventListener("message", (e) => receive(JSON.parse(String(e.data))));
    ws.addEventListener("close", (e) => {
      clearInterval(heartbeat);
      if (state.closed) return;
      console.log(`tv: ${name} disconnected (${e.code}${e.reason ? ` ${e.reason}` : ""}), reconnecting`);
      setTimeout(connect, 2_000);
    });
  };
  connect();
  return {
    close: () => {
      state.closed = true;
      state.ws?.close();
    },
  };
};

export const daemon = async (h: Home, bin = BIN) => {
  const p = Bun.spawn([...bin, "daemon"], {
    env: { ...inherited, ...h.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = { text: "" };
  const collect = (s: ReadableStream<Uint8Array>) =>
    s.pipeTo(
      new WritableStream({
        write: (c) => {
          out.text += new TextDecoder().decode(c);
        },
      }),
    );
  void collect(p.stdout);
  void collect(p.stderr);
  const url = `http://${h.listen}`;
  const up = await until(
    () =>
      fetch(`${url}/health`)
        .then((r) => r.ok || undefined)
        .catch(() => undefined),
    20_000,
  );
  if (!up) console.error(out.text);
  // The daemon mirrors its setup code to SKOOP_HOME while it has no owner.
  const setupCode = await Bun.file(join(h.dir, "setup.code"))
    .text()
    .then((s) => s.trim())
    .catch(() => "");
  const auth = { bearer: "" };
  const tokenOf = async (fields: Record<string, string>, headers: Record<string, string> = {}) => {
    const res = await fetch(`${url}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams(fields),
    });
    const body: { access_token?: string } = await res.json();
    if (!body.access_token) return Promise.reject(new Error(`token: ${res.status} ${JSON.stringify(body)}`));
    auth.bearer = body.access_token;
  };
  return {
    url,
    up,
    setupCode,
    bearer: () => auth.bearer,
    api: <T>(path: string, init: RequestInit = {}): Promise<T> =>
      fetch(url + path, { ...init, headers: { authorization: `Bearer ${auth.bearer}`, ...init.headers } }).then((r) =>
        r.json(),
      ),
    // d.api as the CLI client (client_credentials with the home's secret): the `torrents` scope.
    asCli: async () => {
      const secret = (await Bun.file(join(h.dir, "cli.secret")).text()).trim();
      const basic = Buffer.from(`skoop-cli:${secret}`).toString("base64");
      await tokenOf({ grant_type: "client_credentials", scope: "torrents" }, { authorization: `Basic ${basic}` });
    },
    // Creates the owner over HTTP, as the login page would.
    claim: async (name: string, password: string) => {
      const res = await fetch(`${url}/oauth/claim`, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ token: setupCode, name, password }),
      });
      if (res.status !== 201) return Promise.reject(new Error(`claim: ${res.status} ${await res.text()}`));
    },
    // d.api as a signed-in user: password login, then the code + PKCE flow the web app runs.
    asUser: async (name: string, password: string) => {
      const login = await fetch(`${url}/oauth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ name, password }),
      });
      if (!login.ok) return Promise.reject(new Error(`login: ${login.status} ${await login.text()}`));
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      const verifier = "v".repeat(43);
      const q = new URLSearchParams({
        response_type: "code",
        client_id: "skoop-web",
        redirect_uri: `${url}/callback`,
        scope: "library:read media:read jobs:write follows:write library:write",
        state: "s",
        code_challenge: new Bun.CryptoHasher("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      });
      const authorize = await fetch(`${url}/oauth/authorize?${q}`, { redirect: "manual", headers: { cookie } });
      const code = new URL(authorize.headers.get("location") ?? "", url).searchParams.get("code") ?? "";
      await tokenOf({
        grant_type: "authorization_code",
        client_id: "skoop-web",
        code,
        redirect_uri: `${url}/callback`,
        code_verifier: verifier,
      });
    },
    logs: () => out.text,
    stop: () => {
      p.kill("SIGTERM");
      return p.exited;
    },
  };
};
