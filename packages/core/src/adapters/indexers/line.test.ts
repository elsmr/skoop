import { expect, test } from "bun:test";
import type { IndexerSpec } from "@skoop/contract";
import { lineOf, nameFor, parseLine } from "./line";
import "../../test";

const custom = { kind: "custom" as const, format: "json" as const, kinds: ["movie" as const, "series" as const] };
const SAVED: { name: string; enabled: boolean; spec: IndexerSpec }[] = [
  { name: "plain", enabled: true, spec: { ...custom, url: "https://json.example/s?q={query}", trackers: [] } },
  {
    name: "by-hand",
    enabled: false,
    spec: {
      ...custom,
      url: "https://json.example/s?q={query}&c={cat}&key=a%26b",
      kinds: ["series"],
      cat: { movie: "1 & 2", series: "5#6" },
      trackers: ["udp://t.example:80/announce", "https://u.example/a?x=1&y=2"],
      items: "data.torrents",
      title: "name",
      hash: "info_hash",
      magnet: "magnet",
      link: "torrent.url",
      size: "size",
      seeders: "stats.seeders",
    },
  },
  {
    name: "feed",
    enabled: true,
    spec: { ...custom, format: "rss", url: "https://rss.example/latest", trackers: [], hash: "x:infoHash" },
  },
  { name: "jackett", enabled: true, spec: { kind: "torznab", url: "http://127.0.0.1:9117/torznab", api_key: "k&=#" } },
  { name: "slash-api", enabled: true, spec: { kind: "torznab", url: "https://idx.example/api", api_key: "" } },
];

test.each(SAVED)("an exported line reads back as the same indexer: $name", (x) => {
  const line = lineOf(x);
  expect(line).not.toContain("\n");
  const back = parseLine(line)._unsafeUnwrap();
  expect(back).toEqual({ name: x.name, enabled: x.enabled ? undefined : false, state: "complete", spec: x.spec });
});

test.each([
  [
    "https://s.example/search?cat=1&q=harbor+lights&page=0",
    "https://s.example/search?cat=1&q={query}&page=0",
    "harbor lights",
  ],
  ["https://s.example/api?sort=x&Query=dune", "https://s.example/api?sort=x&Query={query}", "dune"],
  ["https://s.example/rss?s=asc&term=dune", "https://s.example/rss?s=asc&term={query}", "dune"],
  ["https://s.example/rss?q=", "https://s.example/rss?q={query}", "1080p"],
  ["https://s.example/rss?search=1&keywords=dune", "https://s.example/rss?search=1&keywords={query}", "dune"],
  ["https://s.example/api?apikey=K&t=movies&q=dune", "https://s.example/api?apikey=K&t=movies&q={query}", "dune"],
  ["https://s.example/%7Bquery%7D/json", "https://s.example/{query}/json", "1080p"],
  ["https://s.example/api?apikey=K&q=dune", "https://s.example/api?apikey=K&q={query}", "dune"],
  ["https://s.example/s?find=%7BsearchTerms%7D", "https://s.example/s?find={query}", "1080p"],
  ["https://s.example/s?find=%s&x=1", "https://s.example/s?find={query}&x=1", "1080p"],
  ["https://s.example/{q}/json", "https://s.example/{query}/json", "1080p"],
  ["https://s.example/{search}/json", "https://s.example/{query}/json", "1080p"],
  ["https://s.example/{keywords}/json", "https://s.example/{query}/json", "1080p"],
  [
    "https://s.example/get-posts/keywords:harbor%20lights:format:json/",
    "https://s.example/get-posts/keywords:{query}:format:json/",
    "harbor lights",
  ],
  [
    "https://s.example/keywords:%7Bquery%7D:category:%7Bcat%7D:format:json/",
    "https://s.example/keywords:{query}:category:{cat}:format:json/",
    "1080p",
  ],
  ["https://s.example/search/dune/1/?sort=seeders", "https://s.example/search/{query}/1/?sort=seeders", "dune"],
  ["https://s.example/search/all/dune/", "https://s.example/search/all/{query}/", "dune"],
  ["https://s.example/find-it/1080p/rss", "https://s.example/find-it/{query}/rss", "1080p"],
  ["https://s.example/s?find=1080p", "https://s.example/s?find={query}", "1080p"],
  ["  https://s.example/s?q=dune#results ", "https://s.example/s?q={query}", "dune"],
])("a search URL gets its slot: %s", (line, url, word) => {
  expect(parseLine(line)._unsafeUnwrap()).toMatchObject({ state: "found", url, word, options: {} });
});

test("fields after the # are kept for detection", () => {
  expect(parseLine("https://s.example/s?q=x#hash=ih&kinds=series&name=mine")._unsafeUnwrap()).toMatchObject({
    state: "found",
    name: "mine",
    options: { hash: "ih", kinds: ["series"] },
  });
});

test.each([
  [
    "http://127.0.0.1:9117/api/v2.0/indexers/fake/results/torznab/api?apikey=K&t=search&cat=&q=",
    "http://127.0.0.1:9117/api/v2.0/indexers/fake/results/torznab",
  ],
  ["http://prowlarr.example:9696/1/api?apikey=K", "http://prowlarr.example:9696/1"],
  ["https://nab.example/api?t=search&apikey=K&q=dune", "https://nab.example"],
  ["https://nab.example/torznab/?apikey=K", "https://nab.example/torznab"],
])("a Torznab URL is its endpoint and key: %s", (line, url) => {
  expect(parseLine(line)._unsafeUnwrap()).toMatchObject({
    state: "known",
    spec: { kind: "torznab", url, api_key: "K" },
  });
});

test.each([
  ["json.example/s?q=x", "indexer_bad_url"],
  ["https://", "indexer_bad_url"],
  ["http://127.0.0.1:9117/api/v2.0/indexers/fake/results/torznab/", "indexer_needs_key"],
  ["http://127.0.0.1:9696/1/api", "indexer_needs_key"],
  ["https://s.example/s?q=x#hsah=ih", "indexer_bad_option"],
  ["https://s.example/s?apikey=***&q=x", "indexer_key_missing"],
  ["https://s.example/s?q=x#kinds=tv", "indexer_bad_option"],
])("a line that cannot be an indexer says why: %s", (line, code) => {
  expect(parseLine(line)).toBeErr(expect.objectContaining({ code }));
});

test.each([
  ["https://s.example/browse", "https://s.example/browse?", ["q", "query", "search"]],
  ["https://s.example/#/search?q=x", "https://s.example/?", ["q", "query", "search"]],
  [
    "https://s.example/api/search/json?sort=new",
    "https://s.example/api/search/json?sort=new&",
    ["q", "query", "search"],
  ],
  ["https://s.example/rss?quality=1080p&", "https://s.example/rss?quality=1080p&", ["q", "query", "search"]],
  ["https://site.example/1/api?sort=new", "https://site.example/1/api?sort=new&", ["q", "query", "search"]],
  ["https://s.example/rss?s=seeders&cat=1", "https://s.example/rss?s=seeders&cat=1&", ["q", "query", "search"]],
  ["https://s.example/rss?search=1", "https://s.example/rss?search=1&", ["q", "query"]],
])("an address without a search gets guesses: %s", (line, start, keys) => {
  expect(parseLine(line)._unsafeUnwrap()).toMatchObject({
    state: "unsearched",
    urls: keys.map((k) => `${start}${k}={query}`),
    word: "1080p",
  });
});

test.each(["q", "query", "search"])("an empty %s is filled, not added again", (key) => {
  expect(parseLine(`https://s.example/s?${key}=&sort=new`)._unsafeUnwrap()).toMatchObject({
    state: "found",
    url: `https://s.example/s?${key}={query}&sort=new`,
    word: "1080p",
  });
});

test("names come from the site and stay unique", () => {
  const named = (url: string, taken: string[] = []) =>
    nameFor({ spec: { ...custom, url, trackers: [] } }, new Set(taken));
  expect(named("https://www.halden.example/s?q={query}")).toBe("halden");
  expect(named("https://api.halden.example/s", ["halden", "halden-2"])).toBe("halden-3");
  expect(named("http://127.0.0.1:9117/api/v2.0/indexers/fake/results/torznab")).toBe("fake");
  expect(named("http://127.0.0.1:9696/1")).toBe("custom");
});
