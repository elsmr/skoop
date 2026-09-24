import { expect, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { putSetting, TRACKERS_KEY } from "../db/settings";
import { unwrap } from "../test";
import { defaultTrackers, saveIndexer, webIndexer } from "./indexers";

test("trackers: a list in config.toml locks out the saved one", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const cfg = (trackers: string[]) =>
    unwrap(parseConfig({ library: { movies: "/m", series: "/s" }, indexers: { trackers } }));
  putSetting(db, TRACKERS_KEY, ["udp://web.example/announce"])._unsafeUnwrap();
  expect(defaultTrackers(cfg([]), db)._unsafeUnwrap()).toEqual(["udp://web.example/announce"]);
  expect(defaultTrackers(cfg(["udp://cfg.example/announce"]), db)._unsafeUnwrap()).toEqual([
    "udp://cfg.example/announce",
  ]);
});

test("indexers: one named in config.toml cannot be saved or changed from the web", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const torznab = { url: "https://idx.example/api", api_key: "k" };
  const spec = { kind: "torznab" as const, ...torznab };
  const config = unwrap(
    parseConfig({ library: { movies: "/m", series: "/s" }, indexers: { torznab: { toml: torznab } } }),
  );
  const locked = expect.objectContaining({ scope: "invalid", code: "indexer_from_config", params: { name: "toml" } });
  expect(saveIndexer(config, db, { name: "toml", spec, enabled: true })).toBeErr(locked);
  expect(webIndexer(config, db, "toml")).toBeErr(locked);
  expect(webIndexer(config, db, "nope")).toBeErr(expect.objectContaining({ scope: "not-found" }));
  expect(saveIndexer(config, db, { name: "web", spec, enabled: true })).toBeOk(
    expect.objectContaining({ name: "web" }),
  );
  expect(webIndexer(config, db, "web")).toBeOk(expect.objectContaining({ source: "web" }));
});
