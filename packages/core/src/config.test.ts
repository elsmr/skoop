import { configJsonSchema, WIRE_JSON, WIRE_KT, wireJsonSchema, wireKotlin } from "../scripts/schema";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { buildAdapters } from "./adapters";
import { applyEnv, LIBRARY_DEFAULTS, loadSources, parseConfig, parseToml, paths, resolvePaths } from "./config";
import { unwrap } from "./test";

const minimal = { library: { movies: "/m", series: "/s" } };

test("a config without [library] has the default roots, which the web app may replace", () => {
  expect(unwrap(parseConfig({ clients: { builtin: { download_dir: "/d" } } })).library).toEqual(LIBRARY_DEFAULTS);
});

test("defaults fill in", () => {
  const c = unwrap(parseConfig(minimal));
  expect(c.handoff.strategy).toBe("hardlink");
  expect(c.metadata.order).toEqual(["tmdb", "omdb", "mdblist", "tvmaze", "cinemeta"]);
  expect(c.disk.min_free_gb).toBe(20);
});

test("a duration that is not a whole number is reported, not thrown", () => {
  for (const stuck_after_min of [1.5, 1e300])
    expect(parseConfig({ handoff: { stuck_after_min } })).toBeErr(
      expect.objectContaining({ message: expect.stringContaining("handoff.stuck_after_min: ") }),
    );
});

test("what init wrote does not count as set; changed by hand, it does", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "skoop-config-")), "config.toml");
  await Bun.write(path, '[handoff]\nstrategy = "hardlink"\nseed_ratio = 2\n[quality]\nprofile = "compact"\n');
  expect(unwrap(await loadSources(path)).file).toEqual({ handoff: { seed_ratio: 2 }, quality: {} });
});

test("the 4K profile an older init wrote does not count as chosen; one typed by hand does", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "skoop-config-")), "config.toml");
  const quality = async (line: string) => {
    await Bun.write(path, `[quality]\n${line}\n`);
    return unwrap(await loadSources(path)).file.quality;
  };
  expect(await quality('profile = "uhd"                   # builtin: uhd (2160p first, HDR preferred) | hd')).toEqual(
    {},
  );
  expect(await quality('profile = "uhd"')).toEqual({ profile: "uhd" });
  expect(await quality('profile = "hd"                   # builtin: uhd (2160p first, HDR preferred) | hd')).toEqual({
    profile: "hd",
  });
});

test("env overrides nest on double underscore and coerce", () => {
  const raw = applyEnv(minimal, {
    SKOOP_CLIENTS__TRANSMISSION__PASS: "s3cret",
    SKOOP_CLIENTS__TRANSMISSION__URL: "http://x:9091",
    SKOOP_DISK__MIN_FREE_GB: "50",
    SKOOP_HOME: "/ignored",
    SKOOP_CONFIG_DIR: "/ignored",
    SKOOP_DATA_DIR: "/ignored",
    SKOOP_E2E_UPSTREAM: "http://ignored",
  });
  const c = unwrap(parseConfig(raw));
  expect(c.clients.transmission).toEqual({ url: "http://x:9091", pass: "s3cret" });
  expect(c.disk.min_free_gb).toBe(50);
});

test("invalid config reports dotted paths", () => {
  const r = parseConfig({ library: { movies: "/m" }, handoff: { strategy: "nope" } });
  expect(r).toBeErr(
    expect.objectContaining({ message: expect.stringMatching(/library.series.*\n.*handoff.strategy/s) }),
  );
});

const OIDC = { issuer: "https://id.example.com", client_id: "skoop", client_secret: "s3cr3t" };
const oidc = (block: unknown) => parseConfig({ auth: { oidc: block } });
const oidcEnv = (env: Record<string, string>, raw: Record<string, unknown> = {}) =>
  parseConfig(
    applyEnv(raw, Object.fromEntries(Object.entries(env).map(([k, value]) => [`SKOOP_AUTH__OIDC__${k}`, value]))),
  ).map((c) => c.auth.oidc);

test("auth.oidc: absent is off; its defaults", () => {
  expect(unwrap(parseConfig({})).auth.oidc).toBeUndefined();
  expect(unwrap(oidc(OIDC)).auth.oidc).toEqual({
    ...OIDC,
    name: "OpenID Connect",
    scopes: ["openid", "profile"],
    groups_claim: "groups",
    allow_http: false,
  });
});

test("auth.oidc groups: by file and environment as lists, kept as written; an empty or misspelt one is refused", () => {
  const groups = { owner_groups: ["/Admins"], manager_groups: ["a", "A"], viewer_groups: ["family", "12"] };
  expect(unwrap(oidc({ ...OIDC, ...groups, groups_claim: "https://x/roles" })).auth.oidc).toMatchObject(groups);
  const env = {
    OWNER_GROUPS: '["/Admins"]',
    MANAGER_GROUPS: '["a", "A"]',
    VIEWER_GROUPS: '["family", "12"]',
    GROUPS_CLAIM: "123",
  };
  expect(oidcEnv(env, { auth: { oidc: OIDC } })).toBeOk(expect.objectContaining({ ...groups, groups_claim: "123" }));
  // An empty list would read as "nobody" to one person and "not set" to another.
  for (const bad of [[], [""], [1], "admins", { admins: true }])
    expect([bad, oidc({ ...OIDC, owner_groups: bad }).isErr()]).toEqual([bad, true]);
  expect(oidcEnv({ OWNER_GROUPS: "admins" }, { auth: { oidc: OIDC } })).toBeErr(
    expect.objectContaining({ message: expect.stringContaining('must be a list, like ["admins"]') }),
  );
});

test("auth.oidc by environment: text stays text, all digits or JSON included; scopes and allow_http are JSON", () => {
  const env = {
    ISSUER: "https://id.example.com",
    CLIENT_ID: "123456789012345678901234567890",
    CLIENT_SECRET: "0012",
    NAME: "true",
    SCOPES: '["openid", "groups"]',
    ALLOW_HTTP: "true",
  };
  expect(oidcEnv(env)).toBeOk({
    issuer: "https://id.example.com",
    client_id: "123456789012345678901234567890",
    client_secret: "0012",
    name: "true",
    scopes: ["openid", "groups"],
    groups_claim: "groups",
    allow_http: true,
  });
});

test("auth.oidc by environment: empty variables count as unset", () => {
  const empty = { ISSUER: "", CLIENT_ID: "", CLIENT_SECRET: "", NAME: "", SCOPES: "", ALLOW_HTTP: "" };
  expect(oidcEnv(empty)).toBeOk(undefined);
  expect(oidcEnv(empty, { auth: { oidc: OIDC } })).toBeOk(expect.objectContaining(OIDC));
  expect(
    unwrap(parseConfig(applyEnv({ auth: { oidc: { issuer: "", client_id: "" } } }, {}))).auth.oidc,
  ).toBeUndefined();
  expect(oidcEnv({ ...empty, ISSUER: OIDC.issuer, CLIENT_ID: "1", CLIENT_SECRET: "2" })).toBeOk(
    expect.objectContaining({ issuer: OIDC.issuer, client_id: "1", client_secret: "2", allow_http: false }),
  );
});

test("auth.oidc half filled is an error that names what is missing and never prints the secret", () => {
  const message = (r: ReturnType<typeof oidcEnv>) =>
    r.match(
      () => "accepted",
      (f) => `${f.message} ${JSON.stringify(f)}`,
    );
  const half = message(oidcEnv({ CLIENT_SECRET: "31337", CLIENT_ID: "skoop", ISSUER: "" }));
  expect(half).toContain("auth.oidc.issuer: missing");
  expect(message(oidcEnv({ ISSUER: OIDC.issuer }))).toMatch(/client_id: missing.*client_secret: missing/s);
  const wrong = [
    { ...OIDC, client_secret: 31337 },
    { ...OIDC, client_secret: ["31337"] },
    { ...OIDC, client_secret: "31337", issuer: "nope" },
    { ...OIDC, client_secret: "31337", client_secert: "31337" },
    "31337",
  ].map((block) => message(oidc(block).map((c) => c.auth.oidc)));
  const unquoted = message(parseToml("[auth.oidc]\nclient_secret = s31337").map(() => undefined));
  for (const m of [half, unquoted, ...wrong]) {
    expect(m).not.toBe("accepted");
    expect(m).not.toContain("31337");
  }
});

test("auth.oidc.issuer: https, or http on this machine, kept as written; anything else is refused", () => {
  const issuer = (value: string, more = {}) =>
    oidc({ ...OIDC, issuer: value, ...more }).match(
      (c) => c.auth.oidc?.issuer,
      () => "refused",
    );
  for (const good of [
    "https://id.example.com",
    "https://id.example.com/",
    "https://id.example.com/a",
    "https://id.example.com/a/",
    "http://localhost:9000/oidc",
    "http://127.0.0.1:9000",
    "http://[::1]:9000",
  ])
    expect(issuer(good)).toBe(good);
  for (const bad of [
    "",
    "id.example.com",
    "http://id.example.com",
    "http://localhost.example.com",
    "ftp://id.example.com",
    "https://id.example.com?x=1",
    "https://id.example.com/?",
    "https://id.example.com#x",
    "https://id.example.com/#",
    "https://id.example.com/.well-known/openid-configuration",
    "https://user:pass@id.example.com",
    " https://id.example.com",
  ])
    expect([bad, issuer(bad)]).toEqual([bad, "refused"]);
  expect(issuer("http://id.example.com", { allow_http: true })).toBe("http://id.example.com");
  expect(issuer("ftp://id.example.com", { allow_http: true })).toBe("refused");
});

test("auth.oidc.name: fits a button, and is not blank", () => {
  expect(unwrap(oidc({ ...OIDC, name: " Halden ID " })).auth.oidc?.name).toBe("Halden ID");
  for (const name of ["  ", "x".repeat(41)]) expect(oidc({ ...OIDC, name })).toBeErr();
});

test("auth.oidc.scopes: single words only, as they are joined by spaces", () => {
  expect(oidc({ ...OIDC, scopes: ["openid profile"] })).toBeErr();
  expect(oidc({ ...OIDC, scopes: [""] })).toBeErr();
});

const SCIM = { token: "0123456789".repeat(4), token_expires: "2027-12-31" };
const scim = (block: Record<string, unknown>, auth: Record<string, unknown> = { oidc: OIDC }) =>
  parseConfig({ auth: { ...auth, scim: { ...SCIM, ...block } } }).map((c) => c.auth.scim);

test("auth.scim: a long token, a last day, and the provider it belongs to are all needed; none is printed", () => {
  expect(scim({})).toBeOk(expect.objectContaining({ token: SCIM.token, allow_http: false }));
  expect(scim({ token: "a".repeat(32) })).toBeOk();
  const wrong: [Record<string, unknown>, string][] = [
    [{ token: "secret7".repeat(4) + "123" }, "auth.scim.token: must be 32 characters or more"],
    [{ token: "secret7 ".repeat(5) }, "auth.scim.token: may hold only"],
    [{ token: undefined }, "auth.scim.token: "],
    [{ token_expires: undefined }, "auth.scim.token_expires: "],
    ...["never", "2027-02-30", "31-12-2027", "2027-12-31T00:00:00Z", 20271231].map(
      (token_expires): [Record<string, unknown>, string] => [
        { token_expires },
        "auth.scim.token_expires: must be a date",
      ],
    ),
    [{ owner_groups: [] }, "auth.scim.owner_groups: must name a group"],
    [{ tokn: "secret7" }, "auth.scim.tokn: unknown key"],
  ];
  for (const [block, says] of wrong) {
    const message = scim(block).match(
      () => "accepted",
      (f) => JSON.stringify(f),
    );
    expect(message).toContain(says);
    expect(message).not.toContain("secret7");
  }
  expect(scim({}, {})).toBeErr(
    expect.objectContaining({ message: expect.stringContaining("auth.scim: needs auth.oidc") }),
  );
});

test("auth.scim by environment: a token of digits stays text, and empty variables count as unset", () => {
  const env = (vars: Record<string, string>) =>
    parseConfig(
      applyEnv(
        { auth: { oidc: OIDC } },
        Object.fromEntries(Object.entries(vars).map(([k, value]) => [`SKOOP_AUTH__SCIM__${k}`, value])),
      ),
    ).map((c) => c.auth.scim);
  expect(
    env({ TOKEN: SCIM.token, TOKEN_EXPIRES: "2027-12-31", OWNER_GROUPS: '["admins"]', ALLOW_HTTP: "true" }),
  ).toBeOk(expect.objectContaining({ token: SCIM.token, owner_groups: ["admins"], allow_http: true }));
  expect(env({ TOKEN: "", TOKEN_EXPIRES: "", OWNER_GROUPS: "" })).toBeOk(undefined);
  expect(env({ TOKEN: SCIM.token })).toBeErr();
});

test("schema/config.json is generated from ConfigSchema (bun run schema)", async () => {
  const committed = await Bun.file(new URL("../../../schema/config.json", import.meta.url)).json();
  expect(committed).toEqual(configJsonSchema());
});

test("schema/wire.json and the TV app's Wire.kt are generated from the contract (bun run schema)", async () => {
  const wire = wireJsonSchema();
  expect(await Bun.file(WIRE_JSON).json()).toEqual(wire);
  expect(await Bun.file(WIRE_KT).text()).toBe(wireKotlin(wire.$defs));
});

test("every [enrich.<name>] block builds the enricher of that name", () => {
  const c = unwrap(
    parseConfig({ ...minimal, enrich: { subtitles: { subdl: { api_key: "k" } }, trickplay: { enabled: true } } }),
  );
  const built = buildAdapters(c).enrichers.map((e) => e.name);
  const { deadline_days: _, ...blocks } = c.enrich;
  expect(built.toSorted()).toEqual(Object.keys(blocks).toSorted());
});

test("builtin client is always present, last, downloading to ~/Downloads", () => {
  const c = parseConfig({
    library: { movies: "/srv/media/Movies", series: "/srv/media/Series" },
    clients: { transmission: { url: "http://127.0.0.1:9091" } },
  });
  expect(c.isOk() && c.value.clients.builtin.download_dir).toBe(paths.downloads);
  expect(paths.downloads.endsWith("Downloads") || paths.downloads.endsWith("downloads")).toBe(true);
  expect(c.isOk() && buildAdapters(c.value).downloaders.map((d) => d.name)).toEqual(["transmission", "builtin"]);
});

const none = () => false;
const dirs = (p: ReturnType<typeof resolvePaths>) => ({ config: p.configFile, data: p.dataDir });

test("linux keeps XDG dirs", () => {
  expect(dirs(resolvePaths("linux", {}, "/home/u", none))).toEqual({
    config: "/home/u/.config/skoop/config.toml",
    data: "/home/u/.local/share/skoop",
  });
  expect(dirs(resolvePaths("linux", { XDG_CONFIG_HOME: "/c", XDG_DATA_HOME: "/d" }, "/home/u", none))).toEqual({
    config: "/c/skoop/config.toml",
    data: "/d/skoop",
  });
});

test("macOS keeps config and data in Application Support", () => {
  expect(dirs(resolvePaths("darwin", {}, "/Users/u", none))).toEqual({
    config: "/Users/u/Library/Application Support/skoop/config.toml",
    data: "/Users/u/Library/Application Support/skoop",
  });
});

test("windows keeps config in roaming and data in local app data", () => {
  const env = { APPDATA: "C:\\Users\\u\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" };
  expect(dirs(resolvePaths("win32", env, "C:\\Users\\u", none))).toEqual({
    config: "C:\\Users\\u\\AppData\\Roaming\\skoop\\config.toml",
    data: "C:\\Users\\u\\AppData\\Local\\skoop",
  });
});

test("an existing XDG dir on macOS or windows is kept, each dir on its own", () => {
  const legacyData = (dir: string) => dir === "/Users/u/.local/share/skoop";
  expect(dirs(resolvePaths("darwin", {}, "/Users/u", legacyData))).toEqual({
    config: "/Users/u/Library/Application Support/skoop/config.toml",
    data: "/Users/u/.local/share/skoop",
  });
  const legacyConfig = (dir: string) => dir === "C:\\Users\\u\\.config\\skoop";
  expect(dirs(resolvePaths("win32", {}, "C:\\Users\\u", legacyConfig))).toEqual({
    config: "C:\\Users\\u\\.config\\skoop\\config.toml",
    data: "C:\\Users\\u\\AppData\\Local\\skoop",
  });
});

test("SKOOP_CONFIG_DIR and SKOOP_DATA_DIR win over SKOOP_HOME, which wins over the platform", () => {
  const all = () => true;
  expect(dirs(resolvePaths("darwin", { SKOOP_HOME: "/h" }, "/Users/u", all))).toEqual({
    config: "/h/config.toml",
    data: "/h",
  });
  expect(dirs(resolvePaths("darwin", { SKOOP_HOME: "/h", SKOOP_CONFIG_DIR: "/c" }, "/Users/u", all))).toEqual({
    config: "/c/config.toml",
    data: "/h",
  });
  expect(dirs(resolvePaths("linux", { SKOOP_DATA_DIR: "/d" }, "/home/u", all))).toEqual({
    config: "/home/u/.config/skoop/config.toml",
    data: "/d",
  });
});
