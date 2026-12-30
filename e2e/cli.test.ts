import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { daemon, fakes, home, MOVIE, removeTempDirs, seeder, SHOW, skoop, tempDir, TWINS, until } from "./harness";

type Download = {
  id: number;
  state: string;
  episodeKey: string | null;
  release: { title: string; infoHash?: string };
};
type Status = { daemon: unknown; follows: { id: number; state: string; scope: string }[]; downloads: Download[] };

const fake = fakes();
const seed = await seeder();
const h = await home(fake.url);
const d = await daemon(h);

beforeAll(async () => {
  expect(d.up).toBe(true);
  await d.asCli();
});
afterAll(async () => {
  await d.stop();
  await seed.stop();
  await fake.stop();
  removeTempDirs();
});

const downloads = async () => (await skoop(h, "download", "ls", "--json")).json<Download[]>();
const downloadIn = (id: number, ...states: string[]) =>
  until(async () => (await downloads()).find((j) => j.id === id && states.includes(j.state)));

test("init --yes writes a config without prompting", async () => {
  const dir = await tempDir("init");
  const r = await skoop({ ...h, env: { ...h.env, SKOOP_HOME: dir } }, "init", "--yes");
  const file = join(dir, "config.toml");
  expect(existsSync(file)).toBe(true);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await Bun.file(file).text()).toStartWith("#:schema");
  expect(r.stdout + r.stderr).not.toContain("?");
});

test("a fresh install locks no setting; one saved survives a restart, and one that no longer parses does not stop it", async () => {
  type View = { settings: { key: string; value?: unknown; source: string; locked: boolean; pending: boolean }[] };
  const bare = await home(fake.url);
  await unlink(join(bare.dir, "config.toml"));
  const own = { ...bare, env: { ...bare.env, SKOOP_DAEMON__LISTEN: bare.listen } };
  const first = await daemon(own);
  await first.claim("owner", "correct horse");
  const scope = "settings:read settings:write";
  await first.asUser("owner", "correct horse", scope);
  const fresh = await first.api<View>("/api/settings");
  expect(fresh.settings.filter((s) => s.source !== "default")).toMatchObject([
    { key: "daemon.listen", value: bare.listen, source: "env", locked: true, where: "SKOOP_DAEMON__LISTEN" },
  ]);
  const saved = await first.api<View>("/api/settings", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ "daemon.log_level": "debug", "handoff.seed_ratio": 2 }),
  });
  const web = (v: View) => v.settings.filter((s) => s.source === "web").map((s) => [s.key, s.value, s.pending]);
  expect(web(saved)).toEqual([
    ["handoff.seed_ratio", 2, false],
    ["daemon.log_level", "debug", true],
  ]);
  expect(first.logs()).not.toContain("level=debug");
  await first.stop();

  const db = new Database(join(bare.dir, "skoop.db"));
  db.run("UPDATE settings SET value = json_set(value, '$.\"handoff.strategy\"', 'teleport') WHERE key = 'config'");
  db.close();
  const second = await daemon(own);
  expect(second.up).toBe(true);
  await second.asUser("owner", "correct horse", scope);
  expect(web(await second.api<View>("/api/settings"))).toEqual([
    ["handoff.seed_ratio", 2, false],
    ["daemon.log_level", "debug", false],
  ]);
  expect(second.logs()).toContain("handoff.strategy");
  expect(second.logs()).toContain("level=debug");
  await second.stop();
});

test("a daemon whose address is taken, by another Skoop or anything else, exits 4; any other failure is 1", async () => {
  const beside = await skoop(await home(fake.url, { listen: h.listen }), "daemon");
  expect(beside.stderr).toContain("another Skoop server");
  expect(beside.code).toBe(4);

  const other = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("", { status: 404 }) });
  const blocked = await skoop(await home(fake.url, { listen: `127.0.0.1:${other.port}` }), "daemon");
  await other.stop(true);
  expect(blocked.stderr).toContain("cannot listen on");
  expect(blocked.code).toBe(4);

  const broken = await home(fake.url);
  await writeFile(join(broken.dir, "config.toml"), "[daemon]\nlisten = 5\n");
  expect((await skoop(broken, "daemon")).code).toBe(1);
});

test("ambiguous title: exit 3 with candidates, a year or the IMDb id resolves it", async () => {
  const vague = await skoop(h, "download", "northern lights", "--dry-run", "--json");
  expect(vague.code).toBe(3);
  const out: { candidates: string[] } = JSON.parse(vague.stderr);
  expect(out.candidates).toHaveLength(2);
  for (const t of TWINS) expect(vague.stderr).toContain(t.imdb_id);

  // Resolved and searched; no release exists yet, which is exit 1, not 3.
  const dated = await skoop(h, "download", "northern lights 2019", "--dry-run");
  expect(dated.code).toBe(1);
  expect(dated.stderr).toContain("no releases for Northern Lights");
  const pinned = await skoop(h, "download", TWINS[0]?.imdb_id ?? "", "--dry-run");
  expect(pinned.code).toBe(1);
  expect(pinned.stderr).toContain("no releases for Northern Lights");
});

test("get movie: downloads, hardlinks into the library, finishes when seeded", async () => {
  fake.releases.push(await seed.seed("Harbor.Lights.2017.1080p.WEB-DL.x264-GRP"));
  const r = await skoop(h, "download", "harbor lights", "--yes", "--json");
  expect(r.code).toBe(0);
  const [download] = r.json<Download[]>();
  expect(download).toMatchObject({
    state: "downloading",
    release: { title: "Harbor.Lights.2017.1080p.WEB-DL.x264-GRP" },
  });

  const file = join(h.movies, `Harbor Lights (2017) [imdbid-${MOVIE.imdb_id}]`, "Harbor Lights (2017).mkv");
  expect(await until(async () => existsSync(file) || undefined)).toBe(true);
  expect(await Bun.file(file).bytes()).toEqual(seed.sample);
  expect(await downloadIn(download?.id ?? 0, "imported", "done")).toBeDefined();

  // seed_ratio = 0: seeded on completion, so the torrent goes and the library keeps the file.
  expect(await downloadIn(download?.id ?? 0, "done")).toMatchObject({ state: "done" });
  expect(await d.api<unknown[]>("/api/client/torrents")).toEqual([]);
  expect(existsSync(file)).toBe(true);
});

const episode = (n: number) => `Quiet.Signal.S01E0${n}.1080p.WEB-DL.x264-GRP`;
const season = join(h.series, `Quiet Signal (2021) [imdbid-${SHOW.imdb_id}]`, "Season 01");
const seasonFiles = (n: number) =>
  until(async () => {
    // Sidecars (.skoop, subtitles) are not episodes.
    const names = existsSync(season) ? (await readdir(season)).filter((f) => f.endsWith(".mkv")) : [];
    return names.length === n ? names.toSorted() : undefined;
  });

test("get show --season: one download per aired episode, season layout", async () => {
  fake.releases.push(await seed.seed(episode(1)), await seed.seed(episode(2)), await seed.seed(episode(3)));
  const r = await skoop(h, "download", SHOW.imdb_id, "--season", "1", "--yes", "--json");
  expect(r.code).toBe(0);
  const got = r.json<Download[]>();
  expect(got.map((j) => j.episodeKey ?? "").toSorted()).toEqual(["S01E01", "S01E02", "S01E03"]);
  expect(await seasonFiles(3)).toEqual([1, 2, 3].map((n) => `Quiet Signal S01E0${n}.mkv`));
  for (const j of got) expect(await downloadIn(j.id, "done")).toBeDefined();
});

test("follow: waits for the unaired episode, grabs it once it airs", async () => {
  const r = await skoop(h, "follow", SHOW.imdb_id, "--season", "1", "--json");
  expect(r.code).toBe(0);
  const status = (await skoop(h, "status", "--json")).json<Status>();
  expect(status.follows).toEqual([expect.objectContaining({ state: "active", scope: "S01" })]);
  const ls = await skoop(h, "follow", "ls");
  expect(ls.stdout).toContain("Quiet Signal (2021) · S01");

  fake.air();
  fake.releases.push(await seed.seed(episode(4)));
  const check = await skoop(h, "follow", "check");
  expect(check.code).toBe(0);
  expect(check.stdout).toContain(episode(4));
  const download = (await downloads()).find((j) => j.episodeKey === "S01E04");
  expect(await downloadIn(download?.id ?? 0, "done")).toBeDefined();
  expect(await seasonFiles(4)).toHaveLength(4);
});

test("the library lists titles by IMDb id, and an id stands in for a title", async () => {
  type Row = { imdbId: string; kind: string; followed: boolean };
  const ls = (await skoop(h, "library", "ls", "--json")).json<Row[]>();
  expect(ls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ imdbId: MOVIE.imdb_id, kind: "movie", followed: false }),
      expect.objectContaining({ imdbId: SHOW.imdb_id, kind: "series" }),
    ]),
  );
  const follows = async () => (await skoop(h, "follow", "ls", "--all", "--json")).json<{ imdbId: string }[]>();

  const nothing = await skoop(h, "follow", MOVIE.imdb_id);
  expect(nothing.code).toBe(0);
  expect(nothing.stdout).toContain("Harbor Lights (2017) is already on disk; nothing to follow");
  expect((await follows()).some((f) => f.imdbId === MOVIE.imdb_id)).toBe(false);

  expect((await skoop(h, "follow", "rm", SHOW.imdb_id)).code).toBe(0);
  expect((await follows()).some((f) => f.imdbId === SHOW.imdb_id)).toBe(false);
});

test("rm abandons a stalled download and removes its torrent", async () => {
  const stalled = fake.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP");
  fake.releases.push(stalled);
  const r = await skoop(h, "download", TWINS[0]?.imdb_id ?? "", "--yes", "--json");
  expect(r.code).toBe(0);
  const [download] = r.json<Download[]>();
  expect(download?.state).toBe("downloading");
  const torrents = () => d.api<{ hash: string }[]>("/api/client/torrents");
  expect((await torrents()).map((t) => t.hash)).toContain(stalled.infoHash);

  const rm = await skoop(h, "download", "rm", String(download?.id), "--json");
  expect(rm.code).toBe(0);
  expect(rm.json<Download[]>()[0]?.state).toBe("failed");
  expect((await torrents()).map((t) => t.hash)).not.toContain(stalled.infoHash);
});

test("a release with only a .torrent link downloads, and is still there after a restart with the link gone", async () => {
  const site = fakes();
  const stalled = site.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP");
  site.releases.push(stalled);
  const own = await home(site.url);
  const file = join(own.dir, "config.toml");
  await writeFile(file, (await Bun.file(file).text()).replace("http://torznab.fake/torznab", "http://site.fake/links"));
  const first = await daemon(own);
  const r = await skoop(own, "download", TWINS[0]?.imdb_id ?? "", "--yes", "--json");
  expect(r.code).toBe(0);
  const [download] = r.json<Download[]>();
  expect(download?.release.infoHash).toBeUndefined();
  await first.stop();
  await site.stop();

  const second = await daemon(own);
  await second.asCli();
  const listed = await until(async () =>
    (await second.api<{ hash: string }[]>("/api/client/torrents")).find((t) => t.hash === stalled.infoHash),
  );
  expect(listed).toBeDefined();
  expect((await skoop(own, "download", "ls", "--json")).json<Download[]>()).toEqual([
    expect.objectContaining({ id: download?.id, state: "downloading" }),
  ]);
  await second.stop();
}, 90_000);

test("a release picked by hand is grabbed even when the profile turns every candidate away", async () => {
  const cam = fake.stalled("Northern.Lights.2010.HDCAM.x264-GRP");
  fake.releases.push(cam);
  const imdbId = TWINS[0]?.imdb_id ?? "";
  const refused = await skoop(h, "download", imdbId, "--yes");
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain("none acceptable");

  await d.asCli("downloads:write torrents");
  const picked = await d.api<{ downloads: Download[] }>("/api/downloads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ imdbId, release: cam.infoHash }),
  });
  await d.asCli();
  expect(picked.downloads).toEqual([
    expect.objectContaining({ release: expect.objectContaining({ title: cam.title }) }),
  ]);
});

test("a torrent still downloading is not added again; the refusal says which download has it", async () => {
  const imdbId = TWINS[0]?.imdb_id ?? "";
  const before = await downloads();
  const held = before.find(
    (j) => j.state === "downloading" && j.release.title === "Northern.Lights.2010.HDCAM.x264-GRP",
  );
  await d.asCli("downloads:write torrents");
  const res = await fetch(`${d.url}/api/downloads`, {
    method: "POST",
    headers: { authorization: `Bearer ${d.bearer()}`, "content-type": "application/json" },
    body: JSON.stringify({ imdbId, release: held?.release.infoHash, replace: true }),
  });
  await d.asCli();
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    downloads: [],
    skipped: [{ want: "movie", reason: `movie: Northern.Lights.2010.HDCAM.x264-GRP is already download ${held?.id}` }],
  });
  expect(await downloads()).toHaveLength(before.length);
});

test("two grabs of one torrent at once make one download; the other says which", async () => {
  const twin = fake.stalled("Northern.Lights.2010.720p.WEB-DL.x264-GRP");
  fake.releases.push(twin);
  const imdbId = TWINS[0]?.imdb_id ?? "";
  const before = await downloads();
  await d.asCli("downloads:write torrents");
  const grab = () =>
    fetch(`${d.url}/api/downloads`, {
      method: "POST",
      headers: { authorization: `Bearer ${d.bearer()}`, "content-type": "application/json" },
      body: JSON.stringify({ imdbId, release: twin.infoHash, replace: true }),
    }).then(async (r) => ({ status: r.status, text: await r.text() }));
  const both = await Promise.all([grab(), grab()]);
  await d.asCli();
  expect(both.map((b) => b.status)).toEqual([200, 200]);
  const added = (await downloads()).filter((j) => !before.some((b) => b.id === j.id));
  expect(added).toHaveLength(1);
  expect(both.filter((b) => b.text.includes(`is already download ${added[0]?.id}`))).toHaveLength(1);
});

test("organize: dry-run plans, apply moves a messy folder into the layout", async () => {
  const messy = join(h.movies, "Northern.Lights.2019.1080p.BluRay.x264-GRP");
  await mkdir(messy);
  await writeFile(join(messy, "Northern.Lights.2019.1080p.BluRay.x264-GRP.mkv"), seed.sample);

  const plan = await skoop(h, "library", "organize", "movies", "--dry-run", "--json");
  expect(plan.code).toBe(0);
  const proposals: { verified: boolean; moves: { src: string; dst: string }[] }[] = plan.json();
  const target = join(h.movies, `Northern Lights (2019) [imdbid-${TWINS[1]?.imdb_id}]`, "Northern Lights (2019).mkv");
  expect(proposals.filter((p) => p.moves.length)).toEqual([
    expect.objectContaining({ verified: true, moves: [expect.objectContaining({ dst: target })] }),
  ]);
  expect(existsSync(messy)).toBe(true);

  const apply = await skoop(h, "library", "organize", "movies", "-y");
  expect(apply.code).toBe(0);
  expect(existsSync(target)).toBe(true);
  expect(existsSync(messy)).toBe(false);
});
