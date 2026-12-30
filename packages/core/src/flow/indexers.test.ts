import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { putSetting, TRACKERS_KEY } from "../db/settings";
import { unwrap } from "../test";
import { lineOf } from "../adapters";
import { defaultTrackers, importIndexers, indexerEntries, saveIndexer, webIndexer } from "./indexers";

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

// ---- from lines of text ----------------------------------------------------

const HASH = "0123456789abcdef0123456789abcdef01234567";
const ANSWERS: Record<string, () => Response> = {
  "json.example": () => Response.json({ data: { list: [{ name: "Harbor.Lights.2017.1080p", ih: HASH }] } }),
  "xml.example": () =>
    new Response(
      '<rss><item><title>Paper.Moons.1080p</title><enclosure url="https://xml.example/a.torrent"/></item></rss>',
    ),
  "nab.example": () => new Response("<rss><channel></channel></rss>"),
  "page.example": () => new Response("<html></html>"),
};
const sites = () => {
  const fake = (url: string | URL | Request) =>
    Promise.resolve(
      ANSWERS[new URL(url instanceof Request ? url.url : url).host]?.() ?? new Response("", { status: 403 }),
    );
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
};
afterEach(() => mock.restore());

const bare = (indexers = {}) => ({
  db: openDb(":memory:")._unsafeUnwrap(),
  config: unwrap(parseConfig({ library: { movies: "/m", series: "/s" }, indexers })),
});

test("import: each line is answered for, and the ones that work are saved", async () => {
  sites();
  const { db, config } = bare();
  const got = unwrap(
    await importIndexers(config, db, [
      "https://json.example/s?q=harbor",
      "https://xml.example/s?q=paper",
      "https://nab.example/api?apikey=K",
      "https://page.example/s?q=x",
      "https://gone.example/s?q=x",
      "nonsense",
    ]),
  );
  expect(got.map((x) => [x.indexer?.name, x.check.ok, x.check.code])).toEqual([
    ["json", true, undefined],
    ["xml", true, undefined],
    ["nab", "warn", "indexer_no_results"],
    [undefined, false, "indexer_web_page"],
    [undefined, false, "indexer_refused"],
    [undefined, false, "indexer_bad_url"],
  ]);
  expect(got[0]?.check.detail).toBe('1 result for "harbor"');
  expect(
    indexerEntries(config, db)
      ._unsafeUnwrap()
      .map((e) => e.name),
  ).toEqual(["json", "nab", "xml"]);
});

test("import: an export gives the same indexers elsewhere, one that is down included", async () => {
  sites();
  const { db, config } = bare();
  const hand = {
    kind: "custom" as const,
    url: "https://gone.example/s?q={query}",
    format: "json" as const,
    kinds: ["series" as const],
    trackers: ["udp://t.example/announce"],
    items: "odd.place",
    hash: "x",
  };
  unwrap(saveIndexer(config, db, { name: "hand", spec: hand, enabled: false }));
  unwrap(await importIndexers(config, db, ["https://json.example/s?q=x", "https://nab.example/api?apikey=K"]));
  const before = indexerEntries(config, db)._unsafeUnwrap();
  const other = bare();
  unwrap(await importIndexers(other.config, other.db, before.map(lineOf)));
  expect(indexerEntries(other.config, other.db)._unsafeUnwrap()).toEqual(before);
});

test("import: the same address again keeps the mapping made by hand; a new key replaces the old", async () => {
  sites();
  const { db, config } = bare();
  const spec = {
    kind: "custom" as const,
    url: "https://json.example/s?q={query}",
    format: "json" as const,
    kinds: ["movie" as const],
    trackers: [],
    items: "data.list",
    title: "ih",
    hash: "ih",
  };
  unwrap(saveIndexer(config, db, { name: "mine", spec, enabled: true }));
  const nab = (key: string) => `https://nab.example/api?apikey=${key}`;
  const got = unwrap(await importIndexers(config, db, ["https://json.example/s?q=other", nab("old"), nab("new")]));
  expect(got.map((x) => x.indexer?.name)).toEqual(["mine", "nab", "nab"]);
  expect(webIndexer(config, db, "mine")).toBeOk(expect.objectContaining({ spec }));
  expect(webIndexer(config, db, "nab")).toBeOk(
    expect.objectContaining({ spec: expect.objectContaining({ api_key: "new" }) }),
  );
});

test("import: one that config.toml has is left to it, and no other site takes a name in use", async () => {
  sites();
  const { db, config } = bare({ torznab: { toml: { url: "https://nab.example", api_key: "K" } } });
  const [toml] = indexerEntries(config, db)._unsafeUnwrap();
  const lines = [toml ? lineOf(toml) : "", "https://json.example/s?q=x#name=toml"];
  const got = unwrap(await importIndexers(config, db, lines));
  expect(got[0]?.indexer).toMatchObject({ name: "toml", source: "config" });
  expect(got[1]?.indexer).toMatchObject({ name: "toml-2", source: "web" });
  expect(webIndexer(config, db, "toml")).toBeErr();
});
