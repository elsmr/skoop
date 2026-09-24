import { configJsonSchema, WIRE_JSON, WIRE_KT, wireJsonSchema, wireKotlin } from "../scripts/schema";
import { expect, test } from "bun:test";
import { buildAdapters } from "./adapters";
import { applyEnv, parseConfig, paths } from "./config";
import { unwrap } from "./test";

const minimal = { library: { movies: "/m", series: "/s" } };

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
