import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import { buildAdapters } from "../adapters";
import { parseConfig } from "../config";
import {
  getDownload,
  getFollow,
  insertDownload,
  listDownloads,
  listEnrichments,
  listEvents,
  listFollows,
  openDb,
  transition,
  updateFollow,
  upsertItem,
} from "../db";
import type { Download, Downloader, Enricher, Episode, Follow, MediaItem, Metadata, Torrent } from "@skoop/contract";
import type { Strategy } from "../plan/import";
import { hold, unwrap } from "../test";
import { freeBytes, PER_DRIVE } from "../plan/disk";
import { keyframesPath, readKeyframes } from "../plan/keyframes";
import { placeDownloads, PLAYBACK_KEY, putSetting } from "../db/settings";
import { pipeline } from "./pipeline";
import { openSettings } from "./settings";
import { attemptAsync, fromSafe, okAsync } from "@skoop/std/result";
import { tmpdir } from "node:os";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";

afterEach(() => {
  setSystemTime();
  mock.restore();
});

test("a series' episode list is asked for again once the one in hand is minutes old", async () => {
  const config = unwrap(parseConfig({ library: { movies: "/m", series: "/s" } }));
  const listed: Episode[][] = [
    [{ season: 1, episode: 1 }],
    [
      { season: 1, episode: 1 },
      { season: 1, episode: 2 },
    ],
  ];
  const asked: number[] = [];
  const provider: Metadata = {
    name: "fake",
    kinds: ["series"],
    search: () => okAsync([]),
    get: () => okAsync(undefined),
    episodes: () => {
      asked.push(asked.length);
      return okAsync(listed[Math.min(asked.length - 1, 1)] ?? []);
    },
    test: () => Promise.resolve({ name: "fake", ok: true }),
  };
  const pl = pipeline(config, { ...buildAdapters(config), metadata: [provider] }, unwrap(openDb(":memory:")));
  expect(await pl.meta.episodes("tt0000002")).toBeOk(listed[0]);
  expect(await pl.meta.episodes("tt0000002")).toBeOk(listed[0]);
  expect(asked).toHaveLength(1);
  setSystemTime(new Date(Date.now() + 10 * 60_000));
  expect(await pl.meta.episodes("tt0000002")).toBeOk(listed[1]);
});

// ---- swap and stuck downloads ---------------------------------------------

const movie = (imdbId: `tt${string}`, title: string): MediaItem => ({
  imdbId,
  kind: "movie",
  title,
  year: 2017,
  ids: {},
});
const HARBOR = movie("tt0000001", "Harbor Lights");
const PAPER = movie("tt0000003", "Paper Moons");
const SIXTEEN = movie("tt0000004", "Sixteen Below");
const LONE = movie("tt0000005", "Last Train");
const PINNED = movie("tt0000006", "Orbital Decay");
const ROOMY = movie("tt0000007", "Roomy");
const SHOW: MediaItem = {
  imdbId: "tt0000002",
  kind: "series",
  title: "Quiet Signal",
  year: 2017,
  runtimeMin: 60,
  ids: {},
};

// Releases rank by seeders: the first of each title is the best.
const offer = (item: MediaItem, group: string, seeders: number, tags = "1080p.WEB-DL.x264", size = "6 GB") => ({
  title: `${item.title.replaceAll(" ", ".")}.2017.${tags}-${group}`,
  hash: Bun.hash(`${item.imdbId}${group}`).toString(16).padStart(40, "0"),
  size,
  seeders,
});
// Quiet Signal has only single-episode releases, the first too big for a tight disk.
const episodeOffer = (e: number, size: string) => ({
  title: `Quiet.Signal.S01E0${e}.1080p.WEB-DL.x264-AAA`,
  hash: Bun.hash(`${SHOW.imdbId}E${e}`).toString(16).padStart(40, "0"),
  size,
  seeders: 90,
});
const OFFERS = [
  offer(HARBOR, "AAA", 90),
  offer(HARBOR, "BBB", 50),
  offer(HARBOR, "CCC", 10),
  offer(PAPER, "AAA", 90),
  offer(PAPER, "BBB", 50),
  offer(SIXTEEN, "AAA", 90),
  offer(SIXTEEN, "BBB", 50),
  offer(LONE, "AAA", 90),
  offer(PINNED, "AAA", 90, "1080p.WEB-DL.x265"),
  offer(PINNED, "BBB", 50, "2160p.WEB-DL.x265"),
  offer(PINNED, "CCC", 10, "1080p.WEB-DL.x265"),
  offer(ROOMY, "AAA", 90, "1080p.WEB-DL.x264", "18 GB"),
  offer(ROOMY, "BBB", 50, "1080p.WEB-DL.x264", "4 GB"),
  episodeOffer(1, "10 GB"),
  episodeOffer(2, "2 GB"),
  episodeOffer(3, "2 GB"),
];
const EPISODES: Episode[] = [1, 2, 3].map((episode) => ({ season: 1, episode }));
const keyOf = (item: MediaItem, group: string) => offer(item, group, 0).hash;

// `room`: what the download dir may hold before disk.min_free_gb is reached;
// without it the dir does not exist, so free space is unknown and anything fits.
// `external`: a client that cannot read a file in flight, configured in front of the fake
// ("only": instead of it).
const world = async (
  o: {
    room?: number;
    movies?: string[];
    series?: string | string[];
    strategy?: Strategy;
    external?: boolean | "only";
    engine?: true;
    subtitles?: Enricher;
  } = {},
) => {
  const dir = o.room === undefined ? "/nonexistent" : tmpdir();
  const free = o.room === undefined ? undefined : unwrap(await freeBytes(dir));
  const indexer = { down: false };
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(indexer.down ? new Response("down", { status: 404 }) : Response.json(OFFERS)), {
      preconnect: fetch.preconnect,
    }),
  );
  const torrents = new Map<string, Torrent>();
  const removed: string[] = [];
  const reannounced: string[] = [];
  const client: Downloader = {
    name: o.engine ? "builtin" : "fake",
    add: (r) => {
      const clientId = r.infoHash ?? r.title;
      torrents.set(clientId, {
        clientId,
        name: r.title,
        hash: clientId,
        progress: 0,
        sizeBytes: 6e9,
        ratio: 0,
        downloaded: false,
        seeded: false,
        queued: true,
        downloadDir: dir,
        files: [],
      });
      return okAsync(clientId);
    },
    list: () => okAsync([...torrents.values()]),
    open: (clientId, path) => {
      const file = Bun.file(join(torrents.get(clientId)?.downloadDir ?? dir, path));
      return okAsync({
        size: file.size,
        read: (offset, length) => attemptAsync("fake", file.slice(offset, offset + length).bytes()),
        close: () => Promise.resolve(),
      });
    },
    remove: (clientId) => {
      torrents.delete(clientId);
      removed.push(clientId);
      return okAsync(undefined);
    },
    reannounce: (clientId, opts) => {
      if (opts?.automatic) reannounced.push(clientId);
      return okAsync(undefined);
    },
    hook: () => ({
      install: () => okAsync([]),
      uninstall: () => okAsync(undefined),
      status: () => okAsync({ installed: false, detail: "" }),
    }),
    downloadDir: () => okAsync(dir),
    test: () => Promise.resolve({ name: "fake", ok: true }),
  };
  const file = {
    // The one that takes every release listed here.
    quality: { profile: "uhd" },
    library: {
      movies: o.movies ?? mkdtempSync(join(tmpdir(), "skoop-movies-")),
      series: o.series ?? mkdtempSync(join(tmpdir(), "skoop-series-")),
    },
    ...(o.strategy && { handoff: { strategy: o.strategy } }),
    ...(free !== undefined && o.room !== undefined ? { disk: { min_free_gb: (free - o.room) / 1e9 } } : {}),
    indexers: {
      custom: {
        fake: {
          url: "https://indexer.example/s?q={query}",
          format: "json",
          hash: "hash",
          size: "size",
          seeders: "seeders",
        },
      },
    },
  };
  const db = unwrap(openDb(":memory:"));
  const settings = unwrap(openSettings({ path: "/config.toml", file, env: {} }, db));
  const { config } = settings;
  const metadata: Metadata = {
    name: "fake",
    kinds: ["series"],
    search: () => okAsync([]),
    get: () => okAsync(undefined),
    episodes: () => okAsync(EPISODES),
    test: () => Promise.resolve({ name: "fake", ok: true }),
  };
  const enriched: string[] = [];
  const enricher: Enricher = {
    name: "probe",
    essential: true,
    apply: (t) => {
      enriched.push(t.path);
      return okAsync({ status: "done" });
    },
    test: () => Promise.resolve({ name: "probe", ok: true }),
  };
  const staging = mkdtempSync(join(tmpdir(), "skoop-staging-"));
  const pl = pipeline(
    config,
    {
      ...buildAdapters(config),
      downloaders:
        o.external === "only"
          ? [{ ...client, name: "external", open: undefined }]
          : o.external
            ? [{ ...client, name: "external", open: undefined }, client]
            : [client],
      metadata: [metadata],
      enrichers: [enricher, ...(o.subtitles ? [o.subtitles] : [])],
    },
    db,
    undefined,
    staging,
  );
  const grab = async (item: MediaItem, group: string, quality?: string): Promise<Download> => {
    const r = unwrap(await pl.grab({ item }, { release: keyOf(item, group), quality, by: {} }));
    if (!("download" in r)) return expect.unreachable(r.reason);
    return r.download;
  };
  const progress = (d: Download, ratio: number, more: Partial<Torrent> = {}) => {
    const t = torrents.get(d.clientId);
    if (t) torrents.set(d.clientId, { ...t, progress: ratio, queued: false, ...more });
  };
  const state = (d: Download) => unwrap(getDownload(db, d.id))?.state;
  const events = (d: Download) => unwrap(listEvents(db, d.id));
  const later = (minutes: number) => setSystemTime(new Date(Date.now() + minutes * 60_000));
  return {
    pl,
    db,
    settings,
    indexer,
    torrents,
    removed,
    reannounced,
    enriched,
    staging,
    grab,
    progress,
    state,
    events,
    later,
  };
};

test("a stream goes to the client that can read a file in flight; a grab to the client in front; each view says whether its client streams", async () => {
  const w = await world({ external: true });
  const streamed = unwrap(await w.pl.grab({ item: HARBOR }, { stream: true, by: {} }));
  const grabbed = unwrap(await w.pl.grab({ item: PAPER }, { by: {} }));
  expect(streamed).toMatchObject({ download: { client: "fake" } });
  expect(grabbed).toMatchObject({ download: { client: "external" } });
  const views = unwrap(await w.pl.views([streamed, grabbed].flatMap((g) => ("download" in g ? [g.download] : []))));
  expect(views.map((v) => v.stream)).toEqual([true, false]);
});

test("a series stream starts one torrent: the episode it plays when no pack of its season is offered", async () => {
  const w = await world();
  unwrap(upsertItem(w.db, SHOW));
  const r = unwrap(await w.pl.request(SHOW, { seasons: [1], episode: 2, stream: true, by: {} }));
  expect(r.downloads.map((d) => d.episodeKey)).toEqual(["S01E02"]);
  expect(w.torrents.size).toBe(1);
});

test("a stream is refused when no client can read a file in flight", async () => {
  const w = await world({ external: "only" });
  expect(await w.pl.request(HARBOR, { stream: true, by: {} })).toBeErr(
    expect.objectContaining({ code: "stream_unsupported" }),
  );
  expect(w.torrents.size).toBe(0);
});

test("swap: a named release replaces the download, whose torrent and data go", async () => {
  const w = await world();
  const old = await w.grab(HARBOR, "AAA");
  const next = unwrap(await w.pl.swap(old, { release: keyOf(HARBOR, "CCC"), reason: "manual" }));
  expect(next.release.infoHash).toBe(keyOf(HARBOR, "CCC"));
  expect(next.state).toBe("downloading");
  expect(w.state(old)).toBe("failed");
  expect(w.removed).toEqual([old.clientId]);
  expect(w.events(old).at(-1)).toMatchObject({ type: "download.swapped", payload: { to: next.id, reason: "manual" } });
  expect(w.events(next)).toContainEqual(
    expect.objectContaining({ type: "download.requested", payload: { swap: old.id, reason: "manual" } }),
  );
});

test("swap: without a release, the best one left that is neither the current nor one that failed before", async () => {
  const w = await world();
  const burned = await w.grab(HARBOR, "BBB");
  unwrap(await w.pl.abandon(burned, true));
  const old = await w.grab(HARBOR, "AAA");
  const next = unwrap(await w.pl.swap(old, { reason: "manual" }));
  expect(next.release.infoHash).toBe(keyOf(HARBOR, "CCC"));
});

test("swap: with no other release the download is left as it was", async () => {
  const w = await world();
  const old = await w.grab(LONE, "AAA");
  expect(await w.pl.swap(old, { reason: "manual" })).toBeErr(expect.objectContaining({ scope: "invalid" }));
  expect(w.state(old)).toBe("downloading");
  expect(w.removed).toEqual([]);
});

test("swap: searches with the profile the download was grabbed with", async () => {
  const w = await world();
  const old = await w.grab(PINNED, "AAA", "hd");
  const next = unwrap(await w.pl.swap(old, { reason: "manual" }));
  expect(next.release.infoHash).toBe(keyOf(PINNED, "CCC"));
});

test("stuck: a download with no new bytes for handoff.stuck_after_min is swapped by a pass; paused and progressing ones are not", async () => {
  const w = await world();
  const stuck = await w.grab(HARBOR, "AAA");
  const paused = await w.grab(PAPER, "AAA");
  const moving = await w.grab(SIXTEEN, "AAA");
  w.progress(paused, 0.1, { paused: true });
  w.progress(moving, 0.1);
  unwrap(await w.pl.processAll());
  w.later(31);
  w.progress(moving, 0.2);
  unwrap(await w.pl.processAll());
  expect([w.state(stuck), w.state(paused), w.state(moving)]).toEqual(["failed", "downloading", "downloading"]);
  expect(w.events(stuck).map((e) => e.type)).toEqual(expect.arrayContaining(["download.stuck", "download.swapped"]));
  expect(w.events(paused).map((e) => e.type)).not.toContain("download.stuck");
  expect(w.torrents.has(keyOf(HARBOR, "BBB"))).toBe(true);
});

test("stuck: with no other release the download fails, saying so", async () => {
  const w = await world();
  const stuck = await w.grab(LONE, "AAA");
  w.later(31);
  unwrap(await w.pl.processAll());
  expect(w.state(stuck)).toBe("failed");
  expect(w.events(stuck).at(-1)).toMatchObject({
    type: "download.failed",
    payload: { reason: "stuck 30 min; no other release" },
  });
  expect(w.removed).toEqual([stuck.clientId]);
});

test("stuck: while every indexer is down the download is left for the next pass, and stuck is said once", async () => {
  const w = await world();
  const stuck = await w.grab(LONE, "AAA");
  w.indexer.down = true;
  w.later(31);
  unwrap(await w.pl.processAll());
  unwrap(await w.pl.processAll());
  expect(w.state(stuck)).toBe("downloading");
  expect(w.removed).toEqual([]);
  expect(w.events(stuck).filter((e) => e.type === "download.stuck")).toHaveLength(1);
});

// ---- requests and disk space ----------------------------------------------

test("request: a season with no season pack is fetched one download per aired episode", async () => {
  const w = await world();
  const r = unwrap(await w.pl.request(SHOW, { seasons: [1], by: {} }));
  expect(r.downloads.map((d) => d.episodeKey)).toEqual(["S01E01", "S01E02", "S01E03"]);
  expect(r.skipped).toEqual([]);
});

test("request: when no release fits on disk the want is skipped saying why, not failed", async () => {
  const w = await world({ room: -1e15 });
  const r = unwrap(await w.pl.request(HARBOR, { by: {} }));
  expect(r.downloads).toEqual([]);
  expect(r.skipped).toEqual([
    { want: "movie", reason: expect.stringMatching(/^movie: no release fits: [\d.]+ GB free, [\d.]+ GB kept free$/) },
  ]);
});

test("request: an episode too big for the disk is skipped and the rest of the season still comes", async () => {
  const w = await world({ room: 6e9 });
  const r = unwrap(await w.pl.request(SHOW, { seasons: [1], by: {} }));
  expect(r.downloads.map((d) => d.episodeKey)).toEqual(["S01E02", "S01E03"]);
  expect(r.skipped).toEqual([{ want: "S01E01", reason: expect.stringContaining("no release fits") }]);
});

test("request: a better release passed over for space is named in the notes", async () => {
  const w = await world({ room: 6e9 });
  const r = unwrap(await w.pl.request(ROOMY, { by: {} }));
  expect(r.downloads.map((d) => d.release.infoHash)).toEqual([keyOf(ROOMY, "BBB")]);
  expect(r.notes).toEqual(["movie: Roomy.2017.1080p.WEB-DL.x264-AAA (18.0 GB) skipped, not enough space"]);
});

test("request: a picked release that does not fit is refused unless forced; a swap to it too", async () => {
  const w = await world({ room: -1e15 });
  const pick = { release: keyOf(HARBOR, "AAA"), by: {} };
  const refused = unwrap(await w.pl.request(HARBOR, pick));
  expect(refused.downloads).toEqual([]);
  expect(refused.skipped).toEqual([
    { want: "movie", reason: expect.stringMatching(/^movie: needs 6.0 GB, [-\d.]+ GB free/) },
  ]);
  const forced = unwrap(await w.pl.request(HARBOR, { ...pick, force: true }));
  expect(forced.downloads.map((d) => d.release.infoHash)).toEqual([keyOf(HARBOR, "AAA")]);
  const [old] = forced.downloads;
  if (!old) return expect.unreachable();
  const to = keyOf(HARBOR, "BBB");
  expect(await w.pl.swap(old, { release: to, reason: "manual" })).toBeErr(
    expect.objectContaining({ code: "no_space" }),
  );
  expect(unwrap(await w.pl.swap(old, { release: to, reason: "manual", force: true })).release.infoHash).toBe(to);
});

// ---- deleting a season ------------------------------------------------------

test("deleteSeason: the season's files, multi-episode files and downloads go; other seasons and whole-show downloads stay", async () => {
  const series = mkdtempSync(join(tmpdir(), "skoop-season-"));
  const w = await world({ series });
  const show = join(series, "Quiet Signal (2017) [imdbid-tt0000002]");
  const s1 = join(show, "Season 01");
  const gone = [
    join(s1, "Quiet Signal S01E01.mkv"),
    join(s1, "Quiet Signal S01E01.en.srt"),
    join(s1, ".skoop", "Quiet Signal S01E01.trickplay.json"),
    join(s1, "Quiet Signal S01E02E03.mkv"),
  ];
  const kept = join(show, "Season 02", "Quiet Signal S02E01.mkv");
  for (const f of [...gone, kept]) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, "");
  }
  unwrap(upsertItem(w.db, SHOW));
  const download = (episodeKey: string | null) =>
    unwrap(
      insertDownload(w.db, {
        imdbId: SHOW.imdbId,
        episodeKey,
        release: { indexer: "fake", title: `Quiet.Signal.${episodeKey ?? "COMPLETE"}` },
        client: "fake",
        clientId: episodeKey ?? "COMPLETE",
      }),
    );
  const downloads = [download("S01"), download("S01E02"), download(null), download("S02E01")];

  const changed: string[] = [];
  w.pl.watchDisk((id) => changed.push(id));
  const r = unwrap(await w.pl.deleteSeason(SHOW, 1));

  expect(changed).toEqual([SHOW.imdbId]);
  expect(r.removed.toSorted()).toEqual(gone.toSorted());
  expect(r.abandoned).toBe(2);
  expect(existsSync(s1)).toBe(false);
  expect(existsSync(kept)).toBe(true);
  expect(w.removed).toEqual(["S01", "S01E02"]);
  expect(downloads.map(w.state)).toEqual(["failed", "failed", "downloading", "downloading"]);
  expect(unwrap(listEvents(w.db)).filter((e) => e.type === "season.deleted")).toEqual([
    expect.objectContaining({
      payload: { imdbId: SHOW.imdbId, season: 1, paths: r.removed, abandoned: 2, skipped: 0 },
    }),
  ]);
});

test("deleteSeason: follows that would fetch the season again skip it, paused ones too, one of only that season is done, and a pass then wants none of it", async () => {
  const series = mkdtempSync(join(tmpdir(), "skoop-season-"));
  const w = await world({ series });
  const file = join(series, "Quiet Signal (2017) [imdbid-tt0000002]", "Season 01", "Quiet Signal S01E01.mkv");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "");
  const from = unwrap(await w.pl.follow(SHOW, { kind: "from", season: 1 }));
  const only = unwrap(await w.pl.follow(SHOW, { kind: "season", season: 1 }));
  const next = unwrap(await w.pl.follow(SHOW, { kind: "season", season: 2 }));
  const paused = unwrap(updateFollow(w.db, unwrap(await w.pl.follow(SHOW, { kind: "all" })).id, { state: "paused" }));

  expect(unwrap(await w.pl.deleteSeason(SHOW, 1)).skipped).toBe(3);

  const now = (f: Follow) => unwrap(getFollow(w.db, f.id));
  expect(now(from)).toMatchObject({ state: "active", skip: [1] });
  expect(now(only)).toMatchObject({ state: "done", skip: [] });
  expect(now(next)).toMatchObject({ state: "active", skip: [] });
  expect(now(paused)).toMatchObject({ state: "paused", skip: [1] });
  expect(unwrap(listEvents(w.db)).find((e) => e.type === "season.deleted")?.payload).toMatchObject({ skipped: 3 });
  const pass = unwrap(await w.pl.runFollows(unwrap(listFollows(w.db, { state: "active" }))));
  expect(pass.flatMap((r) => r.downloads)).toEqual([]);
  expect(w.torrents.size).toBe(0);
});

test("deleteSeason: a season with nothing on disk and nothing downloading is not found", async () => {
  const w = await world({ series: mkdtempSync(join(tmpdir(), "skoop-season-")) });
  expect(await w.pl.deleteSeason(SHOW, 3)).toBeErr(expect.objectContaining({ scope: "not-found" }));
});

// ---- files of a download ----------------------------------------------------

test("views: a season pack's episode files carry the key import places them as; samples and subtitles carry none", async () => {
  const w = await world();
  unwrap(upsertItem(w.db, SHOW));
  const name = "Quiet.Signal.S01.1080p.WEB-DL.x264-AAA";
  const pack = unwrap(
    insertDownload(w.db, {
      imdbId: SHOW.imdbId,
      episodeKey: "S01",
      release: { indexer: "fake", title: name },
      client: "fake",
      clientId: "PACK",
    }),
  );
  const file = (path: string, bytes: number, doneBytes: number) => ({ path: `${name}/${path}`, bytes, doneBytes });
  w.torrents.set("PACK", {
    clientId: "PACK",
    name,
    hash: "PACK",
    progress: 0.5,
    ratio: 0,
    downloaded: false,
    seeded: false,
    downloadDir: "/dl",
    files: [
      file("Quiet.Signal.S01E01.1080p.WEB-DL.x264-AAA.mkv", 100, 100),
      file("Quiet.Signal.S01E02.1080p.WEB-DL.x264-AAA.mkv", 200, 50),
      file("Quiet.Signal.S01E01.en.srt", 10, 10),
      file("Sample/quiet.signal.s01e01.sample.mkv", 10, 0),
    ],
  });

  const [view] = unwrap(await w.pl.views([pack]));

  expect(view?.torrent?.files.map((f) => f.key)).toEqual(["S01E01", "S01E02", undefined, undefined]);
  expect(await w.pl.episodeProgress(SHOW)).toBeOk(
    new Map([
      ["S01E01", 1],
      ["S01E02", 0.25],
    ]),
  );
  expect(await w.pl.episodeProgress(HARBOR)).toBeOk(new Map());
});

test("views: a movie's files carry no episode key", async () => {
  const w = await world();
  const d = await w.grab(HARBOR, "AAA");
  w.progress(d, 0.5, { files: [{ path: "Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.mkv", bytes: 100, doneBytes: 50 }] });
  unwrap(upsertItem(w.db, HARBOR));
  const [view] = unwrap(await w.pl.views([d]));
  expect(view?.torrent?.files).toEqual([
    { path: "Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.mkv", bytes: 100, doneBytes: 50 },
  ]);
});

// ---- partial import ---------------------------------------------------------

const PACK = "Quiet.Signal.S01.1080p.WEB-DL.x264-AAA";
const packWorld = async (strategy?: Strategy, before: string[] = []) => {
  const series = mkdtempSync(join(tmpdir(), "skoop-partial-lib-"));
  const dl = mkdtempSync(join(tmpdir(), "skoop-partial-dl-"));
  const w = await world({ series: [...before, series], strategy });
  unwrap(upsertItem(w.db, SHOW));
  const pack = unwrap(
    insertDownload(w.db, {
      imdbId: SHOW.imdbId,
      episodeKey: "S01",
      release: { indexer: "fake", title: PACK },
      client: "fake",
      clientId: "PACK",
    }),
  );
  const episode = (e: number) => `${PACK}/Quiet.Signal.S01E0${e}.1080p.WEB-DL.x264-AAA.mkv`;
  mkdirSync(join(dl, PACK));
  const arrive = (e: number, content: string) => writeFileSync(join(dl, episode(e)), content);
  const files = (done: [number, number]) => done.map((doneBytes, i) => ({ path: episode(i + 1), bytes: 4, doneBytes }));
  const torrent = (done: [number, number]) =>
    w.torrents.set("PACK", {
      clientId: "PACK",
      name: PACK,
      hash: "PACK",
      progress: (done[0] + done[1]) / 8,
      ratio: 0,
      downloaded: done.every((d) => d === 4),
      seeded: false,
      downloadDir: dl,
      files: files(done),
    });
  const download = () => unwrap(getDownload(w.db, pack.id));
  const rows = () => unwrap(listEnrichments(w.db, { downloadId: pack.id }));
  return { ...w, series, pack, arrive, torrent, download, rows };
};

test("partial import: a pack's finished episode is placed, queued and recorded while the rest still downloads", async () => {
  const w = await packWorld();
  w.arrive(1, "one!");
  w.arrive(2, "tw");
  w.torrent([4, 2]);

  unwrap(await w.pl.processAll());
  unwrap(await w.pl.processAll());

  const paths = w.download()?.paths ?? [];
  expect(w.download()?.state).toBe("downloading");
  expect(paths).toEqual([expect.stringMatching(/S01E01[^/]*\.mkv$/)]);
  expect(paths.every((p) => p.startsWith(w.series) && existsSync(p))).toBe(true);
  expect(w.rows().map((r) => r.path)).toEqual(paths);
  expect(w.rows().map((r) => r.state)).toEqual(["done"]);
  expect(w.enriched).toEqual(paths);
  expect(w.events(w.pack).filter((e) => e.type === "download.partial")).toEqual([
    expect.objectContaining({ payload: { paths, strategy: "hardlink" } }),
  ]);
});

test("settings saved while it runs count for the next import, follow and pass", async () => {
  const w = await packWorld();
  unwrap(
    await w.settings.save({
      "naming.episode": "{series}/{s00e00} mine.{ext}",
      "handoff.strategy": "copy",
      "handoff.stuck_after_min": 5,
      "follow.movie_wait_days": 10,
    }),
  );
  w.arrive(1, "one!");
  w.torrent([4, 2]);
  unwrap(await w.pl.processAll());
  expect(w.download()?.paths).toEqual([join(w.series, "Quiet Signal", "S01E01 mine.mkv")]);
  expect(w.events(w.pack).find((e) => e.type === "download.partial")?.payload).toMatchObject({ strategy: "copy" });

  const soon = { ...HARBOR, released: { theatrical: "2999-01-01" } };
  expect(unwrap(await w.pl.previewFollow(soon, { kind: "all" })).releasableAt).toBe("2999-01-11");

  const stuck = await w.grab(HARBOR, "AAA");
  w.later(6);
  unwrap(await w.pl.processAll());
  expect(w.state(stuck)).toBe("failed");
});

test("a new movie is downloaded into the folder chosen for movies, at once after the choice", async () => {
  const movies = ["a", "b", "c"].map((n) => mkdtempSync(join(tmpdir(), `skoop-${n}-`)));
  const w = await world({ engine: true, movies });
  unwrap(await w.settings.save({ "disk.save_movies_to": movies[1], "disk.min_free_gb": 0 }));
  expect((await w.grab(HARBOR, "AAA")).downloadDir).toBe(join(movies[1] ?? "", PER_DRIVE));
});

test("with a drive unplugged, a film asked for goes to another folder, unless it was on that drive", async () => {
  const here = mkdtempSync(join(tmpdir(), "skoop-here-"));
  const away = join(tmpdir(), "skoop-unplugged", "Movies");
  const w = await world({ engine: true, movies: [here, away] });
  unwrap(await w.settings.save({ "disk.save_movies_to": away, "disk.min_free_gb": 0 }));
  const { downloads } = unwrap(await w.pl.request(HARBOR, { by: {} }));
  expect(downloads.map((d) => d.downloadDir)).toEqual([join(here, PER_DRIVE)]);

  w.db.$client.run("UPDATE downloads SET state = 'done', paths = ?", [JSON.stringify([join(away, "Harbor.mkv")])]);
  expect(await w.pl.request(HARBOR, { by: {} })).toBeErr(
    expect.objectContaining({ message: expect.stringContaining("is its drive connected?") }),
  );
});

test("the engine's downloads keep the folder they started in", async () => {
  const w = await world({ engine: true });
  unwrap(await w.settings.save({ "clients.builtin.per_drive": false }));
  expect((await w.grab(HARBOR, "AAA")).downloadDir).toBe("/nonexistent");
  w.db.$client.run("UPDATE downloads SET download_dir = NULL");
  unwrap(placeDownloads(w.db, "/before"));
  expect(unwrap(listDownloads(w.db)).map((d) => d.downloadDir)).toEqual(["/before"]);
});

test("partial import: when the pack finishes every episode is placed once and only the new one is enriched", async () => {
  const w = await packWorld();
  const changed: string[] = [];
  w.pl.watchDisk((id) => changed.push(id));
  w.arrive(1, "one!");
  w.arrive(2, "tw");
  w.torrent([4, 2]);
  unwrap(await w.pl.processAll());
  unwrap(await w.pl.processAll());
  expect(changed).toEqual([SHOW.imdbId]);
  const [early] = w.download()?.paths ?? [];

  w.arrive(2, "two!");
  w.torrent([4, 4]);
  unwrap(await w.pl.processAll());

  const paths = w.download()?.paths ?? [];
  expect(w.download()?.state).toBe("imported");
  expect(changed).toEqual([SHOW.imdbId, SHOW.imdbId]);
  expect(paths).toEqual([early, expect.stringMatching(/S01E02[^/]*\.mkv$/)]);
  expect(w.rows().map((r) => r.path)).toEqual(paths);
  expect(w.enriched).toEqual(paths);
});

test("partial import: an episode the client renamed into the library is not placed again when the pack finishes, nor brought back once deleted", async () => {
  for (const deleted of [false, true]) {
    const w = await packWorld();
    w.arrive(1, "one!");
    w.arrive(2, "tw");
    w.torrent([4, 2]);
    unwrap(await w.pl.processAll());
    const [early = ""] = w.download()?.paths ?? [];

    w.arrive(2, "two!");
    w.torrent([4, 4]);
    const t = w.torrents.get("PACK");
    const [one, two] = t?.files ?? [];
    if (!t || !one || !two) return expect.unreachable("no pack");
    rmSync(join(t.downloadDir, one.path));
    if (deleted) rmSync(early);
    w.torrents.set("PACK", { ...t, files: [{ ...one, movedTo: early }, two] });
    unwrap(await w.pl.processAll());

    expect(w.download()?.state).toBe("imported");
    expect(existsSync(early)).toBe(!deleted);
    expect(w.download()?.paths).toEqual([...(deleted ? [] : [early]), expect.stringMatching(/S01E02[^/]*\.mkv$/)]);
  }
});

test("stuck: a download whose drive is gone waits, however long", async () => {
  const w = await world();
  unwrap(await w.settings.save({ "handoff.stuck_after_min": 5 }));
  const d = await w.grab(HARBOR, "AAA");
  w.progress(d, 0.5, { driveGone: true });
  w.later(60);
  unwrap(await w.pl.processAll());
  w.later(60);
  unwrap(await w.pl.processAll());
  expect(w.state(d)).toBe("downloading");
});

test("inflight: a pack's episodes still downloading are listed under their keys, and an index built for one goes beside its library file at import", async () => {
  const w = await packWorld();
  w.arrive(1, "one!");
  w.arrive(2, "tw");
  w.torrent([4, 2]);
  const listed = unwrap(await w.pl.inflight(SHOW));
  expect(listed.map((f) => [f.key, f.doneBytes])).toEqual([
    ["S01E01", 4],
    ["S01E02", 2],
  ]);
  unwrap(putSetting(w.db, PLAYBACK_KEY, { stream_while_downloading: false }));
  expect(await w.pl.inflight(SHOW)).toBeOk([]);
  w.pl.inflightIndexes.set(listed[1]?.id ?? "", { offset: 0.08, times: [0, 4], positions: [10, 20] });

  w.arrive(2, "two!");
  w.torrent([4, 4]);
  unwrap(await w.pl.processAll());
  const placed = w.download()?.paths.find((p) => p.includes("S01E02")) ?? "";
  expect(await readKeyframes(placed)).toBeOk(expect.objectContaining({ offset: 0.08, times: [0, 4] }));
  expect(await Bun.file(keyframesPath(placed)).json()).not.toHaveProperty("positions");
  expect(w.pl.inflightIndexes.size).toBe(0);
});

test("inflight: a download its files ask for more peers asks its client automatically, once, and again only minutes later", async () => {
  const w = await packWorld();
  w.arrive(1, "on");
  w.arrive(2, "tw");
  w.torrent([2, 2]);
  const [one, two] = unwrap(await w.pl.inflight(SHOW));
  if (!one || !two) return expect.unreachable("two episodes in flight");
  unwrap(await one.reannounce());
  unwrap(await two.reannounce());
  expect(w.reannounced).toEqual(["PACK"]);
  w.later(5);
  unwrap(await two.reannounce());
  expect(w.reannounced).toEqual(["PACK", "PACK"]);
});

test("inflight: the video a movie download plays while downloading is the one import places as the movie", async () => {
  const w = await world();
  const dl = mkdtempSync(join(tmpdir(), "skoop-inflight-dl-"));
  unwrap(upsertItem(w.db, HARBOR));
  const d = unwrap(
    insertDownload(w.db, {
      imdbId: HARBOR.imdbId,
      episodeKey: null,
      release: { indexer: "fake", title: "Harbor.Lights.2017.1080p" },
      client: "fake",
      clientId: "FILM",
    }),
  );
  const film = "Harbor.Lights.2017.1080p/Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.mkv";
  const short = "Harbor.Lights.2017.1080p/Intro.mkv";
  mkdirSync(join(dl, "Harbor.Lights.2017.1080p"));
  writeFileSync(join(dl, film), "the film");
  writeFileSync(join(dl, short), "intro");
  const torrent = (downloaded: boolean) =>
    w.torrents.set("FILM", {
      clientId: "FILM",
      name: "Harbor.Lights.2017.1080p",
      hash: "FILM",
      progress: downloaded ? 1 : 0.5,
      ratio: 0,
      downloaded,
      seeded: false,
      downloadDir: dl,
      files: [
        { path: film, bytes: 8, doneBytes: downloaded ? 8 : 4 },
        { path: short, bytes: 5, doneBytes: 5 },
      ],
    });
  torrent(false);
  const listed = unwrap(await w.pl.inflight(HARBOR));
  expect(listed.map((f) => [f.key, f.path])).toEqual([["movie", film]]);

  torrent(true);
  unwrap(await w.pl.processAll());
  const placed = unwrap(getDownload(w.db, d.id))?.paths.find((p) => !p.includes("featurettes")) ?? "";
  expect(await Bun.file(placed).text()).toBe("the film");
});

test("inflight: a movie's own subtitle and a provider's are staged while it downloads, each read through the opener it is handed, listed beside it, and placed beside the library file at import", async () => {
  const asked: string[] = [];
  const subtitles: Enricher = {
    name: "subtitles",
    essential: false,
    apply: (t) =>
      t.source === undefined
        ? okAsync({ status: "skipped" })
        : t.source.read(0, t.source.size).andThen((bytes) => {
            asked.push(`${t.input} ${new TextDecoder().decode(bytes)}`);
            return attemptAsync("fake", Bun.write(t.path.replace(/\.mkv$/, ".fr.srt"), "bonjour")).map(() => ({
              status: "done" as const,
            }));
          }),
    test: () => Promise.resolve({ name: "subtitles", ok: true }),
  };
  const w = await world({ subtitles });
  const dl = mkdtempSync(join(tmpdir(), "skoop-inflight-dl-"));
  unwrap(upsertItem(w.db, HARBOR));
  const d = unwrap(
    insertDownload(w.db, {
      imdbId: HARBOR.imdbId,
      episodeKey: null,
      release: { indexer: "fake", title: "Harbor.Lights.2017.1080p" },
      client: "fake",
      clientId: "FILM",
    }),
  );
  const film = "Harbor.Lights.2017.1080p/Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.mkv";
  const own = "Harbor.Lights.2017.1080p/Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.en.srt";
  mkdirSync(join(dl, "Harbor.Lights.2017.1080p"));
  writeFileSync(join(dl, film), "the film");
  writeFileSync(join(dl, own), "hello");
  const torrent = (downloaded: boolean) =>
    w.torrents.set("FILM", {
      clientId: "FILM",
      name: "Harbor.Lights.2017.1080p",
      hash: "FILM",
      progress: downloaded ? 1 : 0.5,
      ratio: 0,
      downloaded,
      seeded: false,
      downloadDir: dl,
      files: [
        { path: film, bytes: 8, doneBytes: downloaded ? 8 : 4 },
        { path: own, bytes: 5, doneBytes: 5 },
      ],
    });
  torrent(false);
  const [first] = unwrap(await w.pl.inflight(HARBOR));
  if (!first) return expect.unreachable("not in flight");
  expect(first.sidecars).toEqual([]);
  const opened: string[] = [];
  unwrap(await first.stageSubtitles("http://loopback/film", (path) => (opened.push(path ?? film), first.open(path))));
  expect(asked).toEqual(["http://loopback/film the film"]);
  expect(opened.toSorted()).toEqual([film, own].toSorted());
  const [again] = unwrap(await w.pl.inflight(HARBOR));
  expect(again?.sidecars.map((s) => [s.lang, s.path.startsWith(w.staging)])).toEqual([
    ["en", true],
    ["fr", true],
  ]);

  torrent(true);
  unwrap(await w.pl.processAll());
  const placed = unwrap(getDownload(w.db, d.id))?.paths.find((p) => p.endsWith(".mkv")) ?? "";
  const beside = (lang: string) => Bun.file(placed.replace(/\.mkv$/, `.${lang}.srt`)).text();
  expect([await beside("en"), await beside("fr")]).toEqual(["hello", "bonjour"]);
  expect(existsSync(join(w.staging, "fake", "FILM"))).toBe(false);
});

test("inflight: staged subtitles go with a dropped download, and a provider answering after that leaves nothing behind", async () => {
  const asked = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const subtitles: Enricher = {
    name: "subtitles",
    essential: false,
    apply: (t) => {
      asked.resolve(undefined);
      return attemptAsync(
        "fake",
        answer.promise.then(() => Bun.write(t.path.replace(/\.mkv$/, ".fr.srt"), "bonjour")),
      ).map(() => ({ status: "done" as const }));
    },
    test: () => Promise.resolve({ name: "subtitles", ok: true }),
  };
  const w = await world({ subtitles });
  const dl = mkdtempSync(join(tmpdir(), "skoop-inflight-dl-"));
  unwrap(upsertItem(w.db, HARBOR));
  const d = unwrap(
    insertDownload(w.db, {
      imdbId: HARBOR.imdbId,
      episodeKey: null,
      release: { indexer: "fake", title: "Harbor.Lights.2017.1080p" },
      client: "fake",
      clientId: "FILM",
    }),
  );
  const film = "Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.mkv";
  const own = "Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.en.srt";
  writeFileSync(join(dl, film), "the film");
  writeFileSync(join(dl, own), "hello");
  w.torrents.set("FILM", {
    clientId: "FILM",
    name: film,
    hash: "FILM",
    progress: 0.5,
    ratio: 0,
    downloaded: false,
    seeded: false,
    downloadDir: dl,
    files: [
      { path: film, bytes: 8, doneBytes: 4 },
      { path: own, bytes: 5, doneBytes: 5 },
    ],
  });
  const [first] = unwrap(await w.pl.inflight(HARBOR));
  if (!first) return expect.unreachable("not in flight");
  const staging = first.stageSubtitles("http://loopback/film", first.open);
  await asked.promise;
  const root = join(w.staging, "fake", "FILM");
  // The torrent's own is staged at the same time; one written after the drop goes once staging ends.
  while (!existsSync(join(root, film, own))) await Bun.sleep(5);
  unwrap(await w.pl.abandon(d, false));
  expect(existsSync(root)).toBe(false);
  answer.resolve(undefined);
  await staging;
  expect(existsSync(root)).toBe(false);
});

test("inflight: providers are asked while the torrent's own subtitles still arrive, and one of the torrent's over 2 MiB is not read", async () => {
  const asked = Promise.withResolvers<undefined>();
  const subtitles: Enricher = {
    name: "subtitles",
    essential: false,
    apply: () => (asked.resolve(undefined), okAsync({ status: "done" as const })),
    test: () => Promise.resolve({ name: "subtitles", ok: true }),
  };
  const w = await world({ subtitles });
  unwrap(upsertItem(w.db, HARBOR));
  unwrap(
    insertDownload(w.db, {
      imdbId: HARBOR.imdbId,
      episodeKey: null,
      release: { indexer: "fake", title: "Harbor.Lights.2017.1080p" },
      client: "fake",
      clientId: "FILM",
    }),
  );
  const film = "Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.mkv";
  const slow = "Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.en.srt";
  const big = "Harbor.Lights.2017.1080p.WEB-DL.x264-AAA.de.sub";
  w.torrents.set("FILM", {
    clientId: "FILM",
    name: film,
    hash: "FILM",
    progress: 0.5,
    ratio: 0,
    downloaded: false,
    seeded: false,
    downloadDir: mkdtempSync(join(tmpdir(), "skoop-inflight-dl-")),
    files: [
      { path: film, bytes: 8, doneBytes: 4 },
      { path: slow, bytes: 5, doneBytes: 0 },
      { path: big, bytes: 3 * 1024 * 1024, doneBytes: 0 },
    ],
  });
  const [first] = unwrap(await w.pl.inflight(HARBOR));
  if (!first) return expect.unreachable("not in flight");
  const opened: string[] = [];
  const waiting = { size: 5, read: () => fromSafe(new Promise<Uint8Array>(() => {})), close: () => Promise.resolve() };
  const video = { size: 8, read: () => okAsync(new Uint8Array(8)), close: () => Promise.resolve() };
  void first.stageSubtitles("http://loopback/film", (path) => {
    opened.push(path ?? film);
    return okAsync(path === undefined ? video : waiting);
  });
  expect(await Promise.race([asked.promise.then(() => "asked"), Bun.sleep(1_000).then(() => "waited")])).toBe("asked");
  expect(opened.toSorted()).toEqual([film, slow].toSorted());
});

test("several series roots: a pack goes to the one already holding the show, and its later episodes follow", async () => {
  const first = mkdtempSync(join(tmpdir(), "skoop-other-lib-"));
  const w = await packWorld(undefined, [first]);
  mkdirSync(join(w.series, "Quiet Signal (2017) [imdbid-tt0000002]", "Season 02"), { recursive: true });
  w.arrive(1, "one!");
  w.arrive(2, "tw");
  w.torrent([4, 2]);
  unwrap(await w.pl.processAll());
  w.arrive(2, "two!");
  w.torrent([4, 4]);
  unwrap(await w.pl.processAll());

  const paths = w.download()?.paths ?? [];
  expect(paths).toHaveLength(2);
  expect(paths.every((p) => p.startsWith(`${w.series}${sep}`))).toBe(true);
  expect(readdirSync(first)).toEqual([]);
});

test("partial import: under move nothing is placed before the whole torrent is downloaded", async () => {
  const w = await packWorld("move");
  w.arrive(1, "one!");
  w.arrive(2, "tw");
  w.torrent([4, 2]);

  unwrap(await w.pl.processAll());

  expect(w.download()?.paths).toEqual([]);
  expect(w.rows()).toEqual([]);
  expect(existsSync(join(w.series, "Quiet Signal (2017) [imdbid-tt0000002]"))).toBe(false);
});

test("an imported download its client no longer holds is done, not failed", async () => {
  const w = await world();
  const d = await w.grab(HARBOR, "AAA");
  expect(transition(w.db, d.id, "downloading", "imported", ["/m/Harbor Lights (2017).mkv"])).toBeOk(true);
  w.torrents.delete(d.clientId);
  unwrap(await w.pl.processAll());
  expect(w.state(d)).toBe("done");
  expect(w.events(d).at(-1)).toMatchObject({ type: "download.done" });
});

test.skipIf(process.platform !== "win32")(
  "an episode played elsewhere for a moment is deleted after; for long, it stays and the caller hears why",
  async () => {
    const w = await packWorld();
    w.arrive(1, "one!");
    w.arrive(2, "two!");
    w.torrent([4, 4]);
    unwrap(await w.pl.processAll());
    const [first = "", second = ""] = w.download()?.paths ?? [];
    await hold(first, 300, { read: true });
    expect(await w.pl.deleteEpisode(SHOW, "S01E01")).toBeOk();
    expect(existsSync(first)).toBe(false);
    const release = await hold(second, 60_000, { read: true });
    expect(await w.pl.deleteEpisode(SHOW, "S01E02")).toBeErr();
    expect(existsSync(second)).toBe(true);
    await release();
  },
  20_000,
);
