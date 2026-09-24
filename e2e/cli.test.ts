import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daemon, fakes, home, MOVIE, seeder, SHOW, skoop, TWINS, until } from "./harness";

type Download = { id: number; state: string; episodeKey: string | null; release: { title: string } };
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
  fake.stop();
});

const downloads = async () => (await skoop(h, "download", "ls", "--json")).json<Download[]>();
const downloadIn = (id: number, ...states: string[]) =>
  until(async () => (await downloads()).find((j) => j.id === id && states.includes(j.state)));

test("init --yes writes a config without prompting", async () => {
  const dir = await mkdtemp(join(tmpdir(), "skoop-e2e-init-"));
  const r = await skoop({ ...h, env: { ...h.env, SKOOP_HOME: dir } }, "init", "--yes");
  const file = join(dir, "config.toml");
  expect(existsSync(file)).toBe(true);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await Bun.file(file).text()).toStartWith("#:schema");
  expect(r.stdout + r.stderr).not.toContain("?");
});

test("ambiguous title: exit 3 with candidates, a year or --imdb resolves it", async () => {
  const vague = await skoop(h, "download", "northern lights", "--dry-run", "--json");
  expect(vague.code).toBe(3);
  const out: { candidates: string[] } = JSON.parse(vague.stderr);
  expect(out.candidates).toHaveLength(2);
  for (const t of TWINS) expect(vague.stderr).toContain(t.imdb_id);

  // Resolved and searched; no release exists yet, which is exit 1, not 3.
  const dated = await skoop(h, "download", "northern lights 2019", "--dry-run");
  expect(dated.code).toBe(1);
  expect(dated.stderr).toContain("no releases for Northern Lights");
  const pinned = await skoop(h, "download", "--imdb", TWINS[0]?.imdb_id ?? "", "--dry-run");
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
    // The .skoop sidecar (keyframes, trickplay) is not an episode.
    const names = existsSync(season) ? (await readdir(season)).filter((f) => !f.startsWith(".")) : [];
    return names.length === n ? names.toSorted() : undefined;
  });

test("get show --season: one download per aired episode, season layout", async () => {
  fake.releases.push(await seed.seed(episode(1)), await seed.seed(episode(2)), await seed.seed(episode(3)));
  const r = await skoop(h, "download", "--imdb", SHOW.imdb_id, "--season", "1", "--yes", "--json");
  expect(r.code).toBe(0);
  const got = r.json<Download[]>();
  expect(got.map((j) => j.episodeKey).toSorted()).toEqual(["S01E01", "S01E02", "S01E03"]);
  expect(await seasonFiles(3)).toEqual([1, 2, 3].map((n) => `Quiet Signal S01E0${n}.mkv`));
  for (const j of got) expect(await downloadIn(j.id, "done")).toBeDefined();
});

test("follow: waits for the unaired episode, grabs it once it airs", async () => {
  const r = await skoop(h, "follow", "--imdb", SHOW.imdb_id, "--season", "1", "--json");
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

test("rm abandons a stalled download and removes its torrent", async () => {
  const stalled = fake.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP");
  fake.releases.push(stalled);
  const r = await skoop(h, "download", "--imdb", TWINS[0]?.imdb_id ?? "", "--yes", "--json");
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

test("a release picked by hand is grabbed even when the profile turns every candidate away", async () => {
  const cam = fake.stalled("Northern.Lights.2010.HDCAM.x264-GRP");
  fake.releases.push(cam);
  const imdbId = TWINS[0]?.imdb_id ?? "";
  const refused = await skoop(h, "download", "--imdb", imdbId, "--yes");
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
