import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { putSetting, TRACKERS_KEY } from "../db/settings";
import { unwrap } from "../test";
import { lineOf } from "../adapters";
import {
  activeIndexers,
  defaultTrackers,
  importIndexers,
  indexerEntries,
  PUBLIC_TRACKERS,
  saveIndexer,
  webIndexer,
  withTrackers,
} from "./indexers";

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

test("trackers: a fresh install adds the public ones to a bare hash, an emptied list none", async () => {
  sites();
  const { db, config } = bare();
  unwrap(await importIndexers(config, db, ["https://json.example/s?q=harbor"]));
  const announces = async () => {
    const [site] = unwrap(activeIndexers(config, db));
    const [r] = site ? unwrap(await site.search("harbor", "movie")) : [];
    return new URL(r?.magnet ?? "").searchParams.getAll("tr");
  };
  expect(PUBLIC_TRACKERS.length).toBeGreaterThan(5);
  expect(await announces()).toEqual(PUBLIC_TRACKERS);
  unwrap(putSetting(db, TRACKERS_KEY, []));
  expect(await announces()).toEqual([]);
});

test("trackers: a saved magnet without any gets them, one with its own is left alone", () => {
  const release = (magnet: string) => ({ indexer: "x", title: "A", magnet });
  const bareHash = release(`magnet:?xt=urn:btih:${HASH}&dn=A`);
  expect(withTrackers(bareHash, ["udp://t.example:1/a"]).magnet).toBe(
    `${bareHash.magnet}&tr=udp%3A%2F%2Ft.example%3A1%2Fa`,
  );
  const own = release(`magnet:?xt=urn:btih:${HASH}&tr=udp%3A%2F%2Fown.example`);
  expect(withTrackers(own, PUBLIC_TRACKERS)).toBe(own);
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

test("import: an address without a search is saved with the one that works, once", async () => {
  const list = [{ name: "Harbor.Lights.2017.1080p", ih: HASH }];
  const fake = async (url: string | URL | Request) => {
    const word = new URL(url instanceof Request ? url.url : url).searchParams.get("query");
    return Response.json({ list: word === null || word === "1080p" ? list : [] });
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
  const { db, config } = bare();
  const line = "https://s.example/api?sort=new";
  const [first] = unwrap(await importIndexers(config, db, [line]));
  expect(first).toMatchObject({
    check: { ok: true, detail: '1 result for "1080p"' },
    indexer: { name: "s", spec: { url: `${line}&query={query}`, title: "name", hash: "ih" } },
  });
  unwrap(await importIndexers(config, db, [line]));
  expect(indexerEntries(config, db)._unsafeUnwrap()).toHaveLength(1);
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
  const paste = async (...lines: string[]) =>
    unwrap(await importIndexers(config, db, lines)).map((x) => x.indexer?.name);
  expect(await paste("https://json.example/s?q=other", nab("old"))).toEqual(["mine", "nab"]);
  expect(webIndexer(config, db, "mine")).toBeOk(expect.objectContaining({ spec }));
  expect(await paste("https://json.example/s?q=other#kinds=series", nab("new"))).toEqual(["mine", "nab"]);
  expect(webIndexer(config, db, "mine")).toBeOk(expect.objectContaining({ spec: { ...spec, kinds: ["series"] } }));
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

test("import: a line from someone else's list replaces neither a key nor a mapping, and turns nothing on", async () => {
  sites();
  const { db, config } = bare();
  const mine = { kind: "torznab" as const, url: "https://gone.example/results/", api_key: "mine" };
  unwrap(saveIndexer(config, db, { name: "gone", spec: mine, enabled: false }));
  const [entry] = indexerEntries(config, db)._unsafeUnwrap();
  const line = entry ? lineOf(entry) : "";
  const paste = async (l: string) => unwrap(await importIndexers(config, db, [l]))[0]?.indexer?.name;
  expect(await paste(line.replace("#name=gone&enabled=false", "#name=gone"))).toBe("gone");
  expect(webIndexer(config, db, "gone")).toBeOk(expect.objectContaining({ enabled: false }));
  expect(await paste(line.replace("mine", "theirs"))).toBe("gone-2");
  expect(webIndexer(config, db, "gone")).toBeOk(
    expect.objectContaining({ spec: expect.objectContaining({ api_key: "mine" }) }),
  );
  // Theirs is refused, so an address on its own changes nothing either.
  expect(await paste("https://gone.example/results/api?apikey=other")).toBeUndefined();
});

test("import: one address for movies and one for series are two indexers, the same line twice is one", async () => {
  sites();
  const { db, config } = bare();
  const url = "https://json.example/s?q=x";
  const got = unwrap(
    await importIndexers(config, db, [`${url}#kinds=movie`, `${url}#kinds=series`, `${url}#kinds=movie`]),
  );
  expect(got.map((x) => x.indexer?.name)).toEqual(["json", "json-2", "json"]);
});
