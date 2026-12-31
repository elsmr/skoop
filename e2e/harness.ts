import { appendFileSync, existsSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { localUrl } from "@skoop/core";
import { type FakeOidc, fakeOidc, torrentFor } from "@skoop/core/test";
import { RqbitSession } from "@skoop/rqbit";

export const ROOT = resolve(import.meta.dir, "..");

// Every temporary directory made here, for removeTempDirs once whatever writes to them has stopped:
// dev.ts on exit, each e2e file in its afterAll (bun test fires no exit event).
const made: string[] = [];
export const removeTempDirs = () => made.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
export const tempDir = async (prefix: string) => {
  const dir = await mkdtemp(join(tmpdir(), `skoop-e2e-${prefix}-`));
  made.push(dir);
  return dir;
};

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
  cast: ["Mara Okafor", "Tomas Brandt", "Lise Aalto"],
  director: ["Ines Varga"],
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
  cast: ["Tomas Brandt", "June Halloran"],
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
// In the library untagged, under messy release names, for organize to match
// (writeUntagged). The movie's folder carries no year, so it could be either
// Glass Orchard. Never downloaded.
export const UNTAGGED = [
  {
    imdb_id: "tt0000015",
    type: "movie",
    name: "Glass Orchard",
    year: "2016",
    runtime: "101 min",
    imdbRating: "7.0",
    genres: ["Drama"],
  },
  {
    imdb_id: "tt0000016",
    type: "movie",
    name: "Glass Orchard",
    year: "1987",
    runtime: "93 min",
    imdbRating: "6.4",
    genres: ["Drama"],
  },
  {
    imdb_id: "tt0000017",
    type: "series",
    name: "Saltmarsh",
    year: "2015–2016",
    runtime: "40 min",
    status: "Ended",
    imdbRating: "7.7",
    genres: ["Crime"],
    videos: [1, 2].map((e) => ({ season: 1, episode: e, name: `Episode ${e}`, released: daysAgo(3000 - e * 7) })),
  },
];
// The rest of the dev library (e2e/dev.ts decides which are downloaded, stalled,
// followed or left for Add to find; AGENTS.md has the table). No test names these.
// Names repeat across downloaded titles so a title page has someone to follow:
// Ines Varga directed three, Hana Sorel two; Mara Okafor is in three.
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
    cast: ["Mara Okafor", "Felix Duarte"],
    director: ["Hana Sorel"],
  },
  {
    imdb_id: "tt0000007",
    type: "movie",
    name: "Sixteen Below",
    year: "2014",
    runtime: "104 min",
    imdbRating: "6.2",
    genres: ["Thriller"],
    cast: ["Rune Eklund", "Felix Duarte"],
    director: ["Hana Sorel"],
  },
  {
    imdb_id: "tt0000008",
    type: "movie",
    name: "Last Train to Vellmar",
    year: "1998",
    runtime: "131 min",
    imdbRating: "8.4",
    genres: ["Drama", "Mystery"],
    cast: ["Lise Aalto", "Rune Eklund"],
    director: ["Ines Varga"],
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
    cast: ["Mara Okafor", "June Halloran"],
    director: ["Ines Varga"],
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
  {
    imdb_id: "tt0000013",
    type: "series",
    name: "Tidewater Hollow",
    year: "2019–2020",
    runtime: "50 min",
    status: "Ended",
    imdbRating: "7.3",
    genres: ["Mystery"],
    videos: [1, 2, 3, 4, 5, 6].map((e) => ({
      season: 1,
      episode: e,
      name: `Episode ${e}`,
      released: daysAgo(900 - e * 7),
    })),
  },
  {
    imdb_id: "tt0000014",
    type: "movie",
    name: "The Long Night Before the Last Lighthouse Keeper Left Halden",
    year: "2011",
    runtime: "125 min",
    imdbRating: "6.6",
    genres: ["Drama"],
    cast: ["June Halloran"],
  },
  ...UNTAGGED,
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

const SERVICES: Record<string, unknown> = {
  "3/configuration": {},
  "": { Response: "True" },
  "imdb/movie/tt0111161": {
    id: 1,
    imdb_id: "tt0111161",
    title: "Fake",
    year: 2020,
    type: "movie",
    score: 80,
    ratings: [{ source: "imdb", value: 8.1, score: 81, votes: 1000 }],
    streams: [],
  },
  "api/v1/download": {},
  "System/Info": { Version: "10.11.0" },
  "library/sections": { MediaContainer: { Directory: [] } },
};

// One server plays every upstream. Requests arrive through the
// SKOOP_E2E_UPSTREAM rewrite in adapters/http.ts (leading /<host>/) or
// directly (torrent files fetched by the engine).
export const fakes = () => {
  const releases: FakeRelease[] = [];
  const torrents = new Map<string, Uint8Array>();
  const server = Bun.serve({
    // On every address, the port may be one that another program has on this one.
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const u = new URL(req.url);
      const segs = u.pathname.split("/").filter(Boolean);
      if (segs[0]?.includes(".")) segs.shift();
      const [head, ...rest] = segs;
      const key =
        ["api_key", "apikey"].map((k) => u.searchParams.get(k)).find((k) => k !== null) ??
        req.headers.get("x-plex-token") ??
        req.headers.get("api-key") ??
        /Token="([^"]*)"/.exec(req.headers.get("authorization") ?? "")?.[1];
      // What each service that wants a key says to a wrong one, and to any other when it is only tried.
      if (key === "wrong") return new Response("no", { status: 401 });
      if (head === "imdb" && rest[0] !== "movie" && rest[0] !== "show")
        return Response.json({ error: "Invalid media_type. Must be movie or show." }, { status: 400 });
      const tried = SERVICES[segs.join("/")];
      if (tried && key !== undefined) return json(tried);
      // The browser comes here directly, the daemon through the rewrite.
      if (head === "oidc") return idp.handle(req);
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
      // A plain feed: a .torrent link, no info hash and no seeder count.
      if (head === "links") {
        const items = releases.map(
          (r) => `<item><title>${r.title}</title><enclosure url="${r.url}" length="${r.sizeBytes}"/></item>`,
        );
        return new Response(`<rss><channel>${items.join("")}</channel></rss>`);
      }
      if (head === "torznab") {
        const body = u.searchParams.get("t") === "caps" ? "<caps/>" : rss(releases);
        return new Response(body, { headers: { "content-type": "application/xml" } });
      }
      // The same releases from a site with an API of its own, from one with a feed, and from one with neither.
      if (head === "json-search") {
        const found = releases.map((r) => ({
          name: r.title,
          info_hash: r.infoHash,
          magnet: r.magnet,
          download_url: r.url,
          size_bytes: r.sizeBytes,
          peers: { seeders: 50 },
        }));
        return json({ status: "ok", data: { torrents: found } });
      }
      if (head === "rss-search")
        return new Response(rss(releases), { headers: { "content-type": "application/rss+xml" } });
      if (head === "web-page")
        return new Response("<!doctype html><title>Search</title>", { headers: { "content-type": "text/html" } });
      if (head === "torrents") {
        const bytes = torrents.get(rest[0] ?? "");
        return bytes ? new Response(Buffer.from(bytes)) : new Response("no such torrent", { status: 404 });
      }
      // SubDL: one subtitle per asked language; the release name matches the
      // seeded releases' group, so it ranks as a good hit.
      if (head === "api" && rest[1] === "subtitles") {
        const imdb = u.searchParams.get("imdb_id") ?? "";
        const ep = u.searchParams.get("season_number")
          ? `-S${u.searchParams.get("season_number")}E${u.searchParams.get("episode_number")}`
          : "";
        return json({
          status: true,
          subtitles: (u.searchParams.get("languages") ?? "EN").split(",").map((language) => ({
            name: `${imdb}${ep} ${language}`,
            url: `/subtitle/${imdb}${ep}.${language}.srt`,
            language,
            releases: ["Fake.2020.1080p.WEB-DL.x264-GRP"],
          })),
        });
      }
      if (head === "subtitle") {
        return new Response(`1\n00:00:00,500 --> 00:00:01,500\n${rest[0] ?? ""}\n`, {
          headers: { "content-type": "text/plain" },
        });
      }
      // An MCP client's metadata document, for driving the consent page by hand:
      // /oauth/authorize?client_id=https://mcp.example/client.json&redirect_uri=http://127.0.0.1:<any port>/callback&…
      if (head === "client.json") {
        return json({
          client_id: "https://mcp.example/client.json",
          client_name: "Fake MCP Client",
          redirect_uris: ["http://127.0.0.1/callback"],
          grant_types: ["authorization_code", "refresh_token"],
          token_endpoint_auth_method: "none",
        });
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
  const idp = fakeOidc({
    issuer: `${url}/oidc`,
    people: [
      { sub: "person-1", preferred_username: "lena", groups: ["family"] },
      { sub: "person-2", preferred_username: "omar", groups: ["family", "crew"] },
      { sub: "person-3", preferred_username: "ines", groups: ["admins"] },
      { sub: "person-4", preferred_username: "kai", groups: [] },
      // As from a provider that was never told to send groups.
      { sub: "person-5", preferred_username: "mara" },
    ],
  });
  // A torrent no peer has: stays at 0% for as long as a test needs. Not zeros:
  // rqbit preallocates with zeros, and after a restart its check of that file
  // would pass every piece.
  const stalled = (title: string): FakeRelease => {
    const { bytes, infoHash } = torrentFor(`${title}.mkv`, new Uint8Array(1_000_000).fill(0xa5));
    torrents.set(infoHash, bytes);
    return { title, infoHash, url: `${url}/torrents/${infoHash}`, sizeBytes: 3_000_000_000 };
  };
  // E04 airs: what a follow waits for between two checks.
  const air = () => {
    const e4 = SHOW.videos[3];
    if (e4) e4.released = daysAgo(1);
  };
  return { url, idp, releases, stalled, air, stop: () => server.stop(true) };
};

// Two seconds of test pattern: small, but a real Matroska for probe and
// playback. Longer, with noise so it does not compress away, for a download
// that has to take a while.
const sampleVideo = async (dir: string, seconds = 2) => {
  const out = join(dir, "sample.mkv");
  const long = seconds > 2;
  const args = [
    `-f lavfi -i testsrc=duration=${seconds}:size=320x240:rate=25${long ? ",noise=alls=30:allf=t" : ""}`,
    `-f lavfi -i sine=frequency=440:duration=${seconds}`,
    `-c:v libx264 -pix_fmt yuv420p${long ? " -preset ultrafast -g 50 -b:v 350k -maxrate 400k -bufsize 800k" : ""}`,
    "-c:a aac -shortest",
  ].flatMap((s) => s.split(" "));
  await Bun.$`ffmpeg -v error -y ${args} ${out}`.quiet();
  return Bun.file(out).bytes();
};

// A film that says where it is, twelve minutes unless told: a running clock in the picture, a line of
// subtitles every five seconds, and enough tracks for each menu to have a choice.
const filmVideo = async (dir: string, seconds = 720) => {
  const out = join(dir, "film.mkv");
  const stamp = (s: number) => new Date(s * 1000).toISOString().slice(11, 23).replace(".", ",");
  const srt = (say: (s: number) => string) =>
    [...Array(Math.floor(seconds / 5)).keys()]
      .map((i) => `${i + 1}\n${stamp(i * 5 + 0.5)} --> ${stamp(i * 5 + 4)}\n${say(i * 5)}\n`)
      .join("\n");
  const subs = [
    { lang: "eng", say: (s: number) => `This is line ${s / 5 + 1}.\nIt starts at ${s} seconds.` },
    {
      lang: "eng",
      title: "English [SDH]",
      say: (s: number) => `[a clock ticks]\nLine ${s / 5 + 1}, for the hard of hearing.`,
    },
    { lang: "dut", say: (s: number) => `Dit is regel ${s / 5 + 1}.` },
  ];
  await Promise.all(subs.map((t, i) => writeFile(join(dir, `film.${i}.srt`), srt(t.say))));
  const audio = [
    { lang: "eng", title: "Stereo", hz: 220 },
    { lang: "eng", title: "Commentary", hz: 330 },
    { lang: "ger", title: "Stereo", hz: 440 },
  ];
  const args = [
    "-f",
    "lavfi",
    "-i",
    `testsrc=duration=${seconds}:size=640x360:rate=12`,
    ...audio.flatMap((a) => ["-f", "lavfi", "-i", `sine=frequency=${a.hz}:duration=${seconds}`]),
    ...subs.flatMap((_, i) => ["-i", join(dir, `film.${i}.srt`)]),
    ...[0, ...audio.map((_, i) => 1 + i), ...subs.map((_, i) => 1 + audio.length + i)].flatMap((n) => ["-map", `${n}`]),
    ..."-c:v libx264 -pix_fmt yuv420p -preset ultrafast -g 48 -c:a aac -b:a 48k -c:s srt".split(" "),
    ...audio.flatMap((a, i) => [`-metadata:s:a:${i}`, `language=${a.lang}`, `-metadata:s:a:${i}`, `title=${a.title}`]),
    ...subs.flatMap((t, i) => [
      `-metadata:s:s:${i}`,
      `language=${t.lang}`,
      `-metadata:s:s:${i}`,
      `title=${t.title ?? ""}`,
    ]),
  ];
  await Bun.$`ffmpeg -v error -y ${args} ${out}`.quiet();
  return Bun.file(out).bytes();
};

// `uploadBps` throttles every torrent this seeder serves: a download that
// stays in flight long enough to be played while it arrives.
export const seeder = async (o: { seconds?: number; uploadBps?: number } = {}) => {
  const dir = await tempDir("seed");
  const sample = await sampleVideo(dir, o.seconds);
  const port = 40_000 + Math.floor(Math.random() * 20_000);
  const session = await RqbitSession.create(dir, { disableDht: true, enableUpnp: false, listenPort: port });
  if (o.uploadBps) session.updateLimits(undefined, o.uploadBps);
  const seed = async (title: string, content: Uint8Array = sample): Promise<FakeRelease> => {
    const name = `${title}.mkv`;
    await writeFile(join(dir, name), content);
    const { bytes, infoHash } = torrentFor(name, content);
    await session.waitUntilInitialized(await session.addTorrentBuffer(Buffer.from(bytes), { overwrite: true }));
    return {
      title,
      infoHash,
      magnet: `magnet:?xt=urn:btih:${infoHash}&x.pe=127.0.0.1:${port}`,
      sizeBytes: 3_000_000_000,
    };
  };
  // A season pack of which the seeder holds only the episodes `holds` picks:
  // a download of it completes those files and waits for the rest, forever
  // unless another seeder of the same `content` holds them. Its tracker
  // answers nobody; it is there to be listed.
  const seedPack = async (
    title: string,
    episodes: string[],
    holds: (i: number) => boolean,
    content: (i: number) => Uint8Array = () => sample,
  ): Promise<FakeRelease> => {
    const files = episodes.map((e, i) => ({ path: `${e}.mkv`, data: content(i) }));
    await mkdir(join(dir, title));
    const held = files.filter((_, i) => holds(i));
    await Promise.all(held.map((f) => writeFile(join(dir, title, f.path), f.data)));
    const { bytes, infoHash, indexes } = torrentFor(title, files);
    // A seeder fetching another seeder's episodes of the pack would take a share of a
    // throttled seeder meant for the downloader.
    const id = await session.addTorrentBuffer(Buffer.from(bytes), {
      overwrite: true,
      onlyFiles: indexes.filter((_, i) => holds(i)),
    });
    await session.waitUntilInitialized(id);
    return {
      title,
      infoHash,
      magnet: `magnet:?xt=urn:btih:${infoHash}&tr=${encodeURIComponent("http://127.0.0.1:9/announce")}&x.pe=127.0.0.1:${port}`,
      sizeBytes: episodes.length * 1_500_000_000,
    };
  };
  return {
    seed,
    seedPack,
    sample,
    film: (seconds?: number) => filmVideo(dir, seconds),
    port,
    stop: () => session.stop(),
  };
};

// UNTAGGED as a library filled by hand holds it: release names, a sample beside
// the feature, an nfo. Returns the two folders.
export const writeUntagged = async (h: Pick<Home, "movies" | "series">, video: Uint8Array) => {
  const movie = join(h.movies, "Glass.Orchard.1080p.WEB-DL.DD5.1.H264-GRP");
  const series = join(h.series, "Saltmarsh.S01.720p.HDTV.x264-GRP");
  await Promise.all([mkdir(join(movie, "Sample"), { recursive: true }), mkdir(series, { recursive: true })]);
  await Promise.all([
    writeFile(join(movie, "glass.orchard.1080p.web-dl.h264-grp.mkv"), video),
    writeFile(join(movie, "Sample", "glass.orchard.sample.mkv"), video),
    writeFile(join(movie, "Glass.Orchard.1080p.WEB-DL.DD5.1.H264-GRP.nfo"), "release notes\n"),
    writeFile(join(series, "saltmarsh.s01e01.720p.hdtv.x264-grp.mkv"), video),
    writeFile(join(series, "saltmarsh.s01e02.720p.hdtv.x264-grp.mkv"), video),
    writeFile(join(series, "saltmarsh.s01e01.sample.mkv"), video),
  ]);
  return { movie, series };
};

const freePort = () => {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = s.port ?? 0;
  void s.stop(true);
  return port;
};

export type Home = {
  dir: string;
  movies: string;
  series: string;
  downloads: string;
  listen: string;
  env: Record<string, string>;
};

// A throwaway SKOOP_HOME wired to the fakes and the in-process engine.
// `origins`: the addresses the daemon accepts requests for beyond its own (the HMR server, an emulator).
// `idp`: the provider people can sign in at, `fakes().idp`; with `groups`, their groups there decide their role.
// `scim`: what that provider may send people with.
export const home = async (
  fake: string,
  {
    origins = [],
    listen = `127.0.0.1:${freePort()}`,
    idp,
    groups = false,
    scim,
  }: {
    origins?: string[];
    listen?: string;
    idp?: FakeOidc;
    groups?: boolean;
    scim?: { token: string; token_expires: string };
  } = {},
): Promise<Home> => {
  const dir = await tempDir("home");
  const movies = join(dir, "Movies");
  const series = join(dir, "Series");
  const downloads = join(dir, "downloads");
  await Promise.all([movies, series, downloads].map((d) => mkdir(d)));
  await writeFile(
    join(dir, "config.toml"),
    [
      "[library]",
      `movies = ${JSON.stringify(movies)}`,
      `series = ${JSON.stringify(series)}`,
      "[handoff]",
      'strategy = "hardlink"',
      "seed_ratio = 0",
      "[quality]",
      'profile = "hd"',
      "[disk]",
      "min_free_gb = 0",
      "[metadata]",
      'order = ["tmdb", "omdb", "mdblist", "cinemeta"]',
      "[indexers.torznab.fake]",
      'url = "http://torznab.fake/torznab"',
      'api_key = "x"',
      "[clients.builtin]",
      `download_dir = ${JSON.stringify(downloads)}`,
      "[enrich.subtitles]",
      'languages = ["en"]',
      "[enrich.subtitles.subdl]",
      'api_key = "fake"',
      "[daemon]",
      `listen = "${listen}"`,
      ...(origins.length ? [`origins = ${JSON.stringify(origins)}`] : []),
      ...(idp
        ? [
            "[auth.oidc]",
            'name = "Halden ID"',
            `issuer = ${JSON.stringify(idp.issuer)}`,
            `client_id = ${JSON.stringify(idp.clientId)}`,
            `client_secret = ${JSON.stringify(idp.clientSecret)}`,
            ...(groups ? ['owner_groups = ["admins"]', 'manager_groups = ["crew"]', 'viewer_groups = ["family"]'] : []),
            ...(scim ? ["[auth.scim]", `token = "${scim.token}"`, `token_expires = "${scim.token_expires}"`] : []),
          ]
        : []),
      "",
    ].join("\n"),
  );
  return {
    dir,
    movies,
    series,
    downloads,
    listen,
    env: { SKOOP_HOME: dir, SKOOP_E2E_UPSTREAM: fake, SKOOP_E2E_FREE_GB: "1000", NO_COLOR: "1" },
  };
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

// The same at a terminal, where it asks: each answer is typed once its question is on the screen.
export const skoopTyped = async (h: Home, args: string[], answers: [question: string, answer: string][]) => {
  const screen = { text: "", next: 0 };
  const p = Bun.spawn([...BIN, ...args], {
    env: { ...inherited, ...h.env },
    terminal: {
      cols: 200,
      data: (terminal, bytes) => {
        screen.text += new TextDecoder().decode(bytes);
        const [question, answer] = answers[screen.next] ?? [];
        if (question === undefined || !screen.text.includes(question)) return;
        screen.next++;
        terminal.write(`${answer}\r`);
      },
    },
  });
  const code = await p.exited;
  p.terminal?.close();
  return { code, screen: screen.text };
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
export const daemon = async (h: Home, bin = BIN) => {
  const p = Bun.spawn([...bin, "daemon"], {
    env: { ...inherited, ...h.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = { text: "" };
  // Also on disk, so a dev stack's daemon can be tailed from another shell.
  const logFile = join(h.dir, "daemon.log");
  const collect = (s: ReadableStream<Uint8Array>) =>
    s.pipeTo(
      new WritableStream({
        write: (c) => {
          out.text += new TextDecoder().decode(c);
          appendFileSync(logFile, c);
        },
      }),
    );
  void collect(p.stdout);
  void collect(p.stderr);
  const url = localUrl(h.listen);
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
  // The login session cookie, as the web app's sign-in page gets it.
  const login = async (name: string, password: string) => {
    const res = await fetch(`${url}/oauth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ name, password }),
    });
    if (!res.ok) return Promise.reject(new Error(`login: ${res.status} ${await res.text()}`));
    return res.headers.get("set-cookie")?.split(";")[0] ?? "";
  };
  return {
    url,
    up,
    setupCode,
    bearer: () => auth.bearer,
    api: <T>(
      path: string,
      init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
    ): Promise<T> =>
      fetch(url + path, { ...init, headers: { authorization: `Bearer ${auth.bearer}`, ...init.headers } }).then((r) =>
        r.json(),
      ),
    // d.api as the CLI client (client_credentials with the home's secret): the `torrents` scope unless asked.
    asCli: async (scope = "torrents") => {
      const secret = (await Bun.file(join(h.dir, "cli.secret")).text()).trim();
      const basic = Buffer.from(`skoop-cli:${secret}`).toString("base64");
      await tokenOf({ grant_type: "client_credentials", scope }, { authorization: `Basic ${basic}` });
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
    login,
    // d.api as a signed-in user: password login, then the code + PKCE flow the web app runs.
    asUser: async (
      name: string,
      password: string,
      scope = "library:read media:read downloads:write follows:write library:write",
    ) => {
      const cookie = await login(name, password);
      const verifier = "v".repeat(43);
      const q = new URLSearchParams({
        response_type: "code",
        client_id: "skoop-web",
        redirect_uri: `${url}/callback`,
        scope,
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
