import { configJsonSchema, WIRE_JSON, WIRE_KT, wireJsonSchema, wireKotlin } from "../scripts/schema";
import { expect, test } from "bun:test";
import { buildAdapters } from "./adapters";
import { applyEnv, LIBRARY_DEFAULTS, parseConfig, paths, resolvePaths } from "./config";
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
