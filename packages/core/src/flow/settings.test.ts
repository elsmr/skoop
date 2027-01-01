import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import type { SettingsPatch } from "@skoop/contract";
import { errAsync, fail } from "@skoop/std/result";
import type { Table } from "../config";
import { openDb } from "../db";
import { CONFIG_KEY, putSetting, QUALITY_KEY } from "../db/settings";
import { configureLog } from "../log";
import { unwrap } from "../test";
import { boot } from "./boot";
import { saveQuality } from "./quality";
import { ELSEWHERE, openSettings, SETTINGS } from "./settings";

const fresh = () => unwrap(openDb(":memory:"));
const open = (db = fresh(), file: Table = {}, env: Record<string, string> = {}) =>
  unwrap(openSettings({ path: "/etc/config.toml", file, env }, db));
const entry = (s: ReturnType<typeof open>, key: string) => s.view().settings.find((x) => x.key === key);
const refusal = (key: string, message: string | RegExp = /./) =>
  expect.objectContaining({ code: "setting_refused", params: { key }, message: expect.stringMatching(message) });

const dir = mkdtempSync(join(tmpdir(), "skoop-settings-"));
const free = () => {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = s.port ?? 0;
  void s.stop(true);
  return port;
};

// Everything the app can set, with a value to save. A new key in the schema
// fails the test below until it is here, or in ELSEWHERE with the reason.
type Row = { value: unknown; is?: "secret"; restart?: true; with?: SettingsPatch };
const now = (value: unknown, more: SettingsPatch = {}): Row => ({ value, with: more });
const secret = (value: string, more: SettingsPatch = {}): Row => ({ value, is: "secret", with: more });
const later = (value: unknown, more: SettingsPatch = {}): Row => ({ value, restart: true, with: more });
const jellyfin = { "players.jellyfin.url": "http://nas:8096", "players.jellyfin.api_key": "k" };
const plex = { "players.plex.url": "http://nas:32400", "players.plex.token": "k" };
const oidc = {
  "auth.oidc.issuer": "https://id.example",
  "auth.oidc.client_id": "skoop",
  "auth.oidc.client_secret": "s",
};
const scim = { ...oidc, "auth.scim.token": "t".repeat(32), "auth.scim.token_expires": "2999-12-31" };
const TABLE: Record<string, Row> = {
  "handoff.strategy": now("copy"),
  "handoff.seed_ratio": now(1.5),
  "handoff.stuck_after_min": now(0),
  "naming.preset": now("plex"),
  "naming.movie": now("{title}.{ext}"),
  "naming.episode": now("{series}/{s00e00}.{ext}"),
  "titles.*.quality": now("compact"),
  "disk.min_free_gb": now(0.5),
  "metadata.order": now(["cinemeta"]),
  "metadata.tmdb.api_key": secret("k"),
  "metadata.omdb.api_key": secret("k"),
  "metadata.mdblist.api_key": secret("k"),
  "clients.builtin.download_dir": later(join(dir, "downloads")),
  "clients.builtin.per_drive": now(false),
  "clients.builtin.listen_port": later(free()),
  "clients.builtin.download_kbs": later(500),
  "clients.builtin.upload_kbs": later(500),
  "clients.builtin.trackers": later(["udp://t.example:1/announce"]),
  "players.jellyfin.url": now("http://nas:8096", jellyfin),
  "players.jellyfin.api_key": secret("k", jellyfin),
  "players.plex.url": now("http://nas:32400", plex),
  "players.plex.token": secret("k", plex),
  "disk.save_movies_to": now("/media/Movies"),
  "disk.save_series_to": now("/media/Series"),
  "enrich.deadline_days": now(3),
  "enrich.subtitles.languages": now(["nl"]),
  "enrich.subtitles.providers": now(["subdl"]),
  "enrich.subtitles.opensubtitles.api_key": secret("k"),
  "enrich.subtitles.subdl.api_key": secret("k"),
  "enrich.subtitles.sdh": now(true),
  "enrich.trickplay.enabled": now(true),
  "enrich.trickplay.interval": now(10),
  "enrich.trickplay.width": now(320),
  "enrich.trickplay.tile": now(5),
  "enrich.trickplay.quality": now(4),
  "enrich.keyframes.enabled": later(false),
  "enrich.skips.enabled": now(false),
  "enrich.skips.crowd": now(false),
  "enrich.subtitle_timing.enabled": now(false),
  "follow.movie_wait_days": now(10),
  "follow.check_hours": now(12),
  "follow.stale_days": now(10),
  "images.cache_mb": later(10),
  "daemon.listen": later(`127.0.0.1:${free()}`),
  "daemon.hook_url": later("http://host.docker.internal:5700"),
  "daemon.reconcile_min": later(5),
  "daemon.log_level": later("debug"),
  "daemon.origins": later(["https://skoop.example"]),
  "auth.session_days": later(1),
  "auth.refresh_days": later(1),
  "auth.access_minutes": later(5),
  "auth.media_hours": later(1),
  "auth.oidc.issuer": later("https://id.example", oidc),
  "auth.oidc.client_id": later("skoop", oidc),
  "auth.oidc.client_secret": { ...secret("s", oidc), restart: true },
  "auth.oidc.name": later("Halden ID", oidc),
  "auth.oidc.scopes": later(["openid"], oidc),
  "auth.oidc.owner_groups": later(["a"], oidc),
  "auth.oidc.manager_groups": later(["a"], oidc),
  "auth.oidc.viewer_groups": later(["a"], oidc),
  "auth.oidc.groups_claim": later("roles", oidc),
  "auth.oidc.allow_http": later(true, oidc),
  "auth.scim.token": { ...secret("t".repeat(32), scim), restart: true },
  "auth.scim.token_expires": later("2999-12-31", scim),
  "auth.scim.owner_groups": later(["a"], scim),
  "auth.scim.manager_groups": later(["a"], scim),
  "auth.scim.viewer_groups": later(["a"], scim),
  "auth.scim.allow_http": later(true, scim),
  "hwaccel.mode": later("off"),
  "hwaccel.device": later("0"),
  "cast.app_id": now("CC1AD845"),
};
const concrete = (pattern: string) => pattern.replace("titles.*", "titles.tt0000001");

test("every key of the schema is settable here, or listed with where it is", () => {
  const keys = SETTINGS.map((k) => k.path.join("."));
  expect(keys.toSorted()).toEqual(Object.keys(TABLE).toSorted());
  expect(Object.keys(ELSEWHERE)).toHaveLength(8);
});

test("every key has a field in the web app's settings", () => {
  // What the pages put into a key they build.
  const parts: Record<string, string[]> = {
    OIDC: ["auth.oidc"],
    SCIM: ["auth.scim"],
    at: ["auth.oidc", "auth.scim"],
    kind: ["movies", "series"],
  };
  const expand = (key: string): string[] => {
    const [whole, name = ""] = /\$\{([^}]+)\}/.exec(key) ?? [];
    return whole === undefined ? [key] : (parts[name] ?? [name]).flatMap((part) => expand(key.replace(whole, part)));
  };
  // Pinned titles have a list of their own.
  const otherwise = /^titles\.\*\.quality$/;
  const pages = join(import.meta.dir, "../../../web/src/settings");
  const fields = readdirSync(pages)
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => readFileSync(join(pages, f), "utf8"))
    // A field's own key, or those of Services.tsx: the list in use, and the keys a service gets a field for.
    .flatMap((page) => [
      ...page.matchAll(/\bk=(?:"([^"]+)"|\{`([^`]+)`\}|\{(\w+)\})/g),
      ...page.matchAll(/\bIN_USE = "([^"]+)"/g),
      ...[...page.matchAll(/\bkeys: \[([^\]]+)\]/g)].flatMap(([list]) => [...list.matchAll(/"([^"]+)"|`([^`]+)`/g)]),
    ])
    .flatMap(([, plain, built, name]) => expand(plain ?? built ?? `\${${name}}`));
  const keys = SETTINGS.map((k) => k.path.join("."));
  expect(keys.filter((k) => !fields.includes(k) && !otherwise.test(k))).toEqual([]);
});

test.each(Object.entries(TABLE))(
  "%s: saved, listed, in force now or after a restart, cleared",
  async (pattern, row) => {
    const key = concrete(pattern);
    const db = fresh();
    const s = open(db);
    const before = entry(s, key);
    const patch = { ...row.with, [key]: row.value };
    expect(await s.save(patch)).toBeOk(expect.anything());
    expect(entry(s, key)).toMatchObject({
      source: "web",
      locked: false,
      set: true,
      secret: row.is === "secret",
      restart: row.restart === true,
      pending: row.restart === true,
      ...(row.is !== "secret" && { value: row.value }),
    });
    if (row.is === "secret") expect(entry(s, key)).not.toHaveProperty("value");

    const at = (config: object) => key.split(".").reduce<unknown>((x, k) => Object(x)[k], config);
    const inForce = (value: unknown) => JSON.stringify(value) ?? "unset";
    const restarted = open(db);
    if (row.restart) expect(inForce(at(s.config))).not.toBe(inForce(at(restarted.config)));
    else expect(at(s.config)).toEqual(at(restarted.config));
    expect(entry(restarted, key)).toMatchObject({ source: "web", pending: false });

    const cleared = Object.fromEntries(Object.keys(patch).map((k) => [k, null]));
    expect(await s.save(cleared)).toBeOk(expect.anything());
    expect(entry(s, key)).toEqual(before);
  },
);

test("config.toml and the environment win and lock, and say where; what is saved waits underneath", async () => {
  const db = fresh();
  unwrap(await open(db).save({ "disk.min_free_gb": 5, "handoff.seed_ratio": 9 }));
  const s = open(
    db,
    { disk: { min_free_gb: 7 }, players: { plex: { url: "HTTP://me:hun@ter2@nas", token: "file-secret" } } },
    { SKOOP_HANDOFF__SEED_RATIO: "2", SKOOP_METADATA__TMDB: '{"api_key":"env-secret"}' },
  );
  expect(entry(s, "disk.min_free_gb")).toMatchObject({
    value: 7,
    source: "config",
    locked: true,
    where: "/etc/config.toml",
  });
  expect(entry(s, "handoff.seed_ratio")).toMatchObject({ value: 2, source: "env", where: "SKOOP_HANDOFF__SEED_RATIO" });
  expect(entry(s, "metadata.tmdb.api_key")).toMatchObject({ source: "env", where: "SKOOP_METADATA__TMDB", set: true });
  expect(s.config.disk.min_free_gb).toBe(7);
  expect(JSON.stringify(s.view())).not.toMatch(/ter2|file-secret|env-secret/);
  const locked = (key: string, where: string) =>
    expect.objectContaining({ code: "setting_locked", params: { key, where } });
  expect(await s.save({ "disk.min_free_gb": 1 })).toBeErr(locked("disk.min_free_gb", "/etc/config.toml"));
  expect(await s.save({ "handoff.seed_ratio": null })).toBeErr(
    locked("handoff.seed_ratio", "SKOOP_HANDOFF__SEED_RATIO"),
  );
  expect(open(db).config.disk.min_free_gb).toBe(5);
});

test("one bad value saves nothing", async () => {
  const s = open();
  expect(await s.save({ "handoff.seed_ratio": 5, "handoff.strategy": "teleport" })).toBeErr(
    refusal("handoff.strategy"),
  );
  expect(await s.save({ "handoff.seed_ratio": 5, "auth.access_minutes": 0 })).toBeErr(refusal("auth.access_minutes"));
  expect(s.config.handoff.seed_ratio).toBe(1);
  expect(entry(s, "handoff.seed_ratio")?.source).toBe("default");
});

test("a value the daemon could not start or be reached with is refused", async () => {
  const s = open();
  const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const cases: [string, unknown, (string | RegExp)?][] = [
    ["daemon.listen", "nowhere", "host:port"],
    ["daemon.listen", "[::1]:5700", "host:port"],
    ["daemon.listen", "localhost:5700", "127.0.0.1"],
    ["daemon.listen", "127.0.0.1:99999", "host:port"],
    ["daemon.listen", `127.0.0.1:${taken.port}`, "cannot listen there"],
    ["daemon.listen", "203.0.113.1:5700", "cannot listen there"],
    ["daemon.origins", [], "must name an address"],
    ["daemon.origins", ["ftp://x"], /http/],
    ["daemon.reconcile_min", 0],
    ["daemon.reconcile_min", 1.5, "whole number"],
    ["daemon.reconcile_min", 1e12],
    ["auth.session_days", -1],
    ["auth.media_hours", 0],
    ["clients.builtin.listen_port", 70_000],
    ["clients.builtin.listen_port", 5700, "Skoop itself"],
    ["clients.builtin.download_kbs", 0.5, "whole number"],
    ["clients.builtin.download_dir", "downloads", "absolute"],
    ["clients.builtin.download_dir", ` ${dir}`, "absolute"],
    ["players.jellyfin.url", "http://nas:8096", undefined],
    ["naming.movie", "{title", undefined],
    ["naming.movie", "{nonsense}.{ext}"],
    ["titles.nope.quality", "hd", "IMDb id"],
    ["titles.tt0000001.quality", "nope", "no quality profile"],
    ["auth.scim.token", "short"],
    ["cast.app_id", "x"],
  ];
  for (const [key, value, message] of cases) {
    const r = await s.save({ [key]: value });
    expect([key, value, r.isErr()]).toEqual([key, value, true]);
    if (message) expect(r).toBeErr(refusal(key, message));
  }
  expect(await s.save({ "clients.builtin.download_dir": join(import.meta.path, "x") })).toBeErr(
    expect.objectContaining({ code: "root_not_writable" }),
  );
  expect(await s.save({ "players.jellyfin.url": "http://a:b@nas", "players.jellyfin.api_key": "k" })).toBeErr(
    refusal("players.jellyfin.url", "password"),
  );
  await taken.stop(true);
  expect(s.view().settings.filter((x) => x.source !== "default")).toEqual([]);
});

test("where new titles go is set in the app while the environment holds the folders, and only to one of them", async () => {
  const s = open(
    undefined,
    {},
    {
      SKOOP_LIBRARY__MOVIES: '["/media/Movies","/more/movies"]',
      SKOOP_LIBRARY__SERIES: "/media/Series",
    },
  );
  const key = "disk.save_movies_to";
  expect(await s.save({ [key]: "/more/series" })).toBeErr(refusal(key, "/media/Movies, /more/movies"));
  expect(await s.save({ [key]: "/more/movies" })).toBeOk(expect.anything());
  expect(s.config.disk.save_movies_to).toBe("/more/movies");
  unwrap(await s.save({ [key]: null }));
  expect(s.config.disk.save_movies_to).toBeUndefined();
});

test("a library folder ending in /* is every folder inside it at the start; none is fine beside another", () => {
  const more = mkdtempSync(join(tmpdir(), "skoop-more-"));
  for (const name of ["Zolder", "Arjan extra", ".hidden", "lost+found"]) mkdirSync(join(more, name));
  writeFileSync(join(more, "file"), "");
  const roots = (movies: unknown) =>
    open(undefined, {}, { SKOOP_LIBRARY__MOVIES: JSON.stringify(movies), SKOOP_LIBRARY__SERIES: "/s" }).config.library
      .movies;
  symlinkSync(join(more, "nowhere"), join(more, "broken"));
  expect(roots(["/media/Movies", join(more, "Zolder"), `${more}/*`])).toEqual([
    "/media/Movies",
    join(more, "Zolder"),
    join(more, "Arjan extra"),
  ]);
  expect(roots(["/media/Movies", "/nonexistent/*"])).toEqual(["/media/Movies"]);
  expect(roots("/nonexistent/*")).toEqual(["/nonexistent/*"]);
});

test("keys that are not settable here say where they are, and unknown ones that they are unknown", async () => {
  const s = open();
  const unknown = (message: string) =>
    expect.objectContaining({ code: "setting_unknown", message: expect.stringContaining(message) });
  expect(await s.save({ "library.movies": "/m" })).toBeErr(unknown("PUT /api/settings/library"));
  expect(await s.save({ "indexers.torznab.x.api_key": "k" })).toBeErr(unknown("/api/indexers"));
  for (const key of ["nope", "handoff", "handoff.strategy.x", "titles.tt1", "__proto__.x", ""])
    expect(await s.save({ [key]: 1 })).toBeErr(unknown("no setting"));
});

test("a secret refused is not quoted, and one saved goes only where it was saved for", async () => {
  const s = open();
  const wrong = await s.save({ "metadata.tmdb.api_key": 31337 });
  expect(wrong).toBeErr(refusal("metadata.tmdb.api_key", "must be text"));
  expect(JSON.stringify(wrong)).not.toContain("31337");
  unwrap(await s.save(jellyfin));
  const moved = { "players.jellyfin.url": "http://elsewhere:8096" };
  expect(await s.save(moved)).toBeErr(refusal("players.jellyfin.api_key", "needed again"));
  expect(await s.save({ ...moved, "players.jellyfin.api_key": "k2" })).toBeOk(expect.anything());
});

test("whoever is asked about a save hears what would be in force, only once the rest is right, and can refuse it", async () => {
  const s = open();
  const heard: (string | undefined)[] = [];
  const no = (next: { auth: { oidc?: { issuer: string } } }) => {
    heard.push(next.auth.oidc?.issuer);
    return errAsync(fail("test", "no"));
  };
  expect(await s.save({ ...oidc, "auth.access_minutes": 0 }, no)).toBeErr(refusal("auth.access_minutes"));
  expect(heard).toEqual([]);
  expect(await s.save(oidc, no)).toBeErr(expect.objectContaining({ message: "no" }));
  expect(heard).toEqual(["https://id.example"]);
  expect(entry(s, "auth.oidc.issuer")?.set).toBe(false);
});

test("saved values that no longer parse are left out by block, with a warning; the rest stays", () => {
  const db = fresh();
  const lines: [string, unknown][] = [];
  configureLog({ sinks: [(_, msg, fields) => lines.push([msg, fields.keys])] });
  unwrap(
    putSetting(db, CONFIG_KEY, {
      ...oidc,
      "auth.oidc.owner_groups": [],
      "auth.scim.token": "t".repeat(32),
      "auth.scim.token_expires": "2999-12-31",
      "handoff.seed_ratio": 4,
      "gone.since": 1,
    }),
  );
  const s = open(db);
  configureLog({ sinks: [] });
  expect(s.config.auth.oidc).toBeUndefined();
  expect(s.config.auth.scim).toBeUndefined();
  expect(s.config.handoff.seed_ratio).toBe(4);
  expect(lines).toEqual([
    [
      expect.stringContaining("no longer valid"),
      [...Object.keys(oidc), "auth.oidc.owner_groups", "auth.scim.token", "auth.scim.token_expires", "gone.since"],
    ],
  ]);
});

test("a secret in the environment and the rest of its block saved in the app make one", async () => {
  const db = fresh();
  unwrap(await open(db).save(oidc));
  const { "auth.oidc.client_secret": _, ...rest } = oidc;
  unwrap(putSetting(db, CONFIG_KEY, { ...rest, "handoff.strategy": "teleport" }));
  const s = open(db, {}, { SKOOP_AUTH__OIDC__CLIENT_SECRET: "from-env" });
  expect(s.config.auth.oidc).toMatchObject({ issuer: "https://id.example", client_secret: "from-env" });
  expect(s.config.handoff.strategy).toBe("hardlink");
});

test("the daemon and the engine never end up on one port, whichever is saved last", async () => {
  const port = free();
  const s = open();
  unwrap(await s.save({ "clients.builtin.listen_port": port }));
  expect(await s.save({ "daemon.listen": `0.0.0.0:${port}` })).toBeErr(refusal("daemon.listen", "torrents"));
});

test("quality rules once saved over every profile are dropped, and said so once; config.toml's stay", async () => {
  const db = fresh();
  const lines: unknown[] = [];
  configureLog({ sinks: [(_, _msg, fields) => lines.push(fields.rules)] });
  unwrap(
    putSetting(db, CONFIG_KEY, {
      "quality.audio": ["nl"],
      "quality.movie.bitrate.1080p.max": 10,
      "titles.tt0000001.quality": "hd",
    }),
  );
  const s = open(db, { quality: { min_seeders: 2 } });
  open(db);
  configureLog({ sinks: [] });
  expect(s.config.quality).toEqual({ profiles: {}, min_seeders: 2, movie: {}, episode: {} });
  expect(s.config.titles).toEqual({ tt0000001: { quality: "hd" } });
  expect(lines).toEqual([{ "quality.audio": ["nl"], "quality.movie.bitrate.1080p.max": 10 }]);
  expect(await s.save({ "quality.audio": ["nl"] })).toBeErr(expect.objectContaining({ code: "setting_unknown" }));
});

test("a profile a title is pinned to cannot be taken away", async () => {
  const db = fresh();
  const s = open(db);
  unwrap(saveQuality(s.config, db, { profiles: { tv: { base: "hd" } } }));
  unwrap(await s.save({ "titles.tt0000001.quality": "tv" }));
  expect(saveQuality(s.config, db, { profiles: {} })).toBeErr(
    expect.objectContaining({ code: "profile_unresolved", params: { name: "tv" } }),
  );
  unwrap(await s.save({ "titles.tt0000001.quality": null }));
  expect(saveQuality(s.config, db, { profiles: {} })).toBeOk(expect.anything());
});

test("two saves at once both stay", async () => {
  const s = open();
  await Promise.all([s.save({ "handoff.seed_ratio": 2 }), s.save({ "disk.min_free_gb": 3 })]);
  expect([s.config.handoff.seed_ratio, s.config.disk.min_free_gb]).toEqual([2, 3]);
});

test("a running pipeline takes up providers, players and subtitles as they are saved", async () => {
  const db = fresh();
  const s = open(db);
  const { adapters, pipeline } = boot(s.config, db);
  const gpu = adapters.hwaccel;
  expect([pipeline.meta.names("movie"), pipeline.players]).toEqual([["cinemeta"], []]);
  expect(pipeline.enrichers.map((e) => e.name)).not.toContain("subtitles");
  unwrap(
    await s.save({
      ...jellyfin,
      "metadata.tmdb.api_key": "k",
      "enrich.subtitles.subdl.api_key": "k",
      "disk.min_free_gb": 3,
    }),
  );
  expect([pipeline.meta.names("movie"), pipeline.players]).toEqual([["tmdb", "cinemeta"], ["jellyfin"]]);
  expect(pipeline.enrichers.map((e) => e.name)).toContain("subtitles");
  expect(pipeline.keep).toBe(3e9);
  expect(adapters.hwaccel).toBe(gpu);
});

test("a title may be pinned to a profile made in the app", async () => {
  const db = fresh();
  unwrap(putSetting(db, QUALITY_KEY, { profiles: { tv: { base: "hd" } } }));
  const s = open(db, { titles: { tt0000002: { quality: "hd" } } });
  unwrap(await s.save({ "titles.tt0000001.quality": "tv" }));
  expect(s.config.titles).toEqual({ tt0000001: { quality: "tv" }, tt0000002: { quality: "hd" } });
  expect(entry(s, "titles.tt0000002.quality")?.locked).toBe(true);
  expect(entry(s, "titles.tt0000001.quality")?.locked).toBe(false);
});
