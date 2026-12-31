import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { unwrap } from "../../test";
import { detect } from "./detect";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const serve = (body: string) => {
  const fake = () => Promise.resolve(new Response(body));
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
};
afterEach(() => mock.restore());

const look = async (body: string, options = {}) => {
  serve(body);
  return unwrap(await detect("x", { url: "https://s.example/?q={query}", word: "dune", options }));
};

test("JSON with nested results: the list, and each field by name and value", async () => {
  const d = await look(
    JSON.stringify({
      status: "ok",
      categories: [{ id: 1, name: "Movies" }],
      data: {
        torrents: [
          {
            id: 7,
            uploader: { name: "someone" },
            attributes: { release_name: "Harbor.Lights.2017.1080p.WEB-DL" },
            title: "Harbor Lights",
            url: "https://s.example/torrent/7",
            info_hash: HASH.toUpperCase(),
            size: "1.4 GiB",
            size_bytes: 1503238553,
            stats: { seeders: 12, leechers: 3 },
            added: 1700000000,
          },
          {
            id: 8,
            uploader: { name: null },
            attributes: { release_name: "Harbor.Lights.2017.2160p.WEB-DL" },
            title: "Harbor Lights",
            url: "https://s.example/torrent/8",
            info_hash: HASH,
            size: "9 GiB",
            size_bytes: 9663676416,
            stats: { seeders: 0, leechers: 0 },
          },
        ],
      },
    }),
  );
  expect(d.spec).toMatchObject({
    kind: "custom",
    format: "json",
    items: "data.torrents",
    title: "attributes.release_name",
    hash: "info_hash",
    size: "size_bytes",
    seeders: "stats.seeders",
  });
  expect(d.spec).toHaveProperty("link", undefined);
  expect(d.releases.map((r) => [r.title, r.sizeBytes, r.seeders])).toEqual([
    ["Harbor.Lights.2017.1080p.WEB-DL", 1503238553, 12],
    ["Harbor.Lights.2017.2160p.WEB-DL", 9663676416, 0],
  ]);
});

test("JSON as a bare array, with a download link and a size in no known unit", async () => {
  const d = await look(JSON.stringify([{ name: "Paper Moons", downloadUrl: "https://s.example/get/1", size: 1400 }]));
  expect(d.spec).toMatchObject({ items: undefined, title: "name", link: "downloadUrl", size: undefined });
  expect(d.releases).toHaveLength(1);
});

test("a field given by hand wins over the one found", async () => {
  const body = JSON.stringify({ r: [{ title: "Paper Moons", alt: "Papier", ih: HASH }] });
  const d = await look(body, { title: "alt", kinds: ["movie"] });
  expect(d.spec).toMatchObject({ title: "alt", hash: "ih", kinds: ["movie"] });
  expect(d.releases[0]?.title).toBe("Papier");
});

test.each([
  [{ title: "Tidewater 1", quality: "1080p WEB-DL", hash: HASH }, "title"],
  [{ category: { name: "Movies 1080p" }, title: "Tidewater 1", hash: HASH }, "title"],
  [{ heading: "Tidewater.1984.1080p.WEB-DL", hash: HASH }, "heading"],
])("a quality or a category is not the title: %j", async (item, title) => {
  expect((await look(JSON.stringify([item]))).spec).toMatchObject({ title });
});

test("a list of something else beside the results is not the results", async () => {
  const item = { title: "A", hash: HASH };
  const d = await look(JSON.stringify({ trending: [item, item], results: [item] }));
  expect(d.spec).toMatchObject({ items: "results" });
  const none = await look(JSON.stringify({ trending: [item, item], results: [] }));
  expect(none.problem?.code).toBe("indexer_no_sample");
});

test.each([[["1,234", "0"]], [[120, 0, -1]], [["120", "0", "N/A"]]])(
  "seeder counts, some unknown: %j",
  async (counts) => {
    const d = await look(JSON.stringify(counts.map((seeders) => ({ title: "A", hash: HASH, seeders }))));
    expect(d.spec).toMatchObject({ seeders: "seeders" });
  },
);

test("one-letter field names: by name and by what is in them", async () => {
  const item = {
    pk: "94f999",
    n: "Dune.2021.1080p",
    a: 1795190266,
    c: "Movies",
    s: 4445809629,
    se: 18,
    le: 0,
    h: HASH,
  };
  const d = await look(JSON.stringify({ page_size: 50, results: [item, { ...item, se: 0, le: 6 }] }));
  expect(d.spec).toMatchObject({ items: "results", title: "n", hash: "h", size: "s", seeders: "se" });
  expect(d.releases[0]).toMatchObject({ sizeBytes: 4445809629, seeders: 18 });
});

test("a season is neither a size nor seeders", async () => {
  const d = await look(JSON.stringify([{ title: "A", hash: HASH, s: 1, se: 2, e: 3 }]));
  expect(d.spec).toMatchObject({ size: undefined, seeders: undefined });
});

test("a size in kilobytes is left out", async () => {
  const d = await look(JSON.stringify([{ title: "A", hash: HASH, size_kb: 4200000 }]));
  expect(d.spec).toMatchObject({ size: undefined });
});

test("RSS: what the reader finds by itself stays unmapped, the rest is found", async () => {
  const d = await look(`<?xml version="1.0"?><rss xmlns:x="u"><channel><title>Site</title>
<item><title>Harbor.Lights.2017.1080p</title><link>https://s.example/1</link>
<description><![CDATA[<b>Size</b> 1 GB]]></description>
<x:infoHash>${HASH}</x:infoHash><x:size>1.4 GiB</x:size><x:seeders>5</x:seeders></item></channel></rss>`);
  expect(d.spec).toMatchObject({
    format: "rss",
    title: undefined,
    hash: "x:infoHash",
    size: "x:size",
    seeders: "x:seeders",
  });
  expect(d.releases[0]).toMatchObject({ infoHash: HASH, seeders: 5, sizeBytes: Math.round(1.4 * 1024 ** 3) });
});

test("RSS with Torznab attributes, or a magnet as enclosure, needs no mapping", async () => {
  const attrs = await look(
    `<rss><channel><item><title>A</title><torznab:attr name="infohash" value="${HASH}"/><torznab:attr name="size" value="5"/></item></channel></rss>`,
  );
  expect(attrs.releases[0]).toMatchObject({ infoHash: HASH, sizeBytes: 5 });
  const magnet = `magnet:?xt=urn:btih:${HASH}`;
  const enclosed = await look(
    `<rss><channel><item><title>A</title><link>https://s.example/1</link><enclosure url="${magnet}" length="9"/></item></channel></rss>`,
  );
  expect(enclosed.releases[0]).toMatchObject({ magnet, url: "https://s.example/1" });
});

test.each([
  [
    "results without a torrent",
    JSON.stringify({ list: [{ title: "A", url: "https://s.example/a" }] }),
    "indexer_no_fields",
  ],
  [
    "RSS that only links to pages",
    "<rss><item><title>A</title><link>https://s.example/a</link></item></rss>",
    "indexer_no_fields",
  ],
  ["no results to learn from", JSON.stringify({ results: [] }), "indexer_no_sample"],
  ["an empty feed", "<rss><channel></channel></rss>", "indexer_no_sample"],
  ["JSON without a list", JSON.stringify({ error: "bad key" }), "indexer_not_understood"],
  ["plain text", "hello", "indexer_not_understood"],
])("not an indexer yet: %s", async (_, body, code) => {
  const d = await look(body);
  expect(d.problem?.code).toBe(code);
  expect(d.releases).toEqual([]);
});

test("a web page is told apart from an answer", async () => {
  serve("<!DOCTYPE html><html><body>Sign in</body></html>");
  const r = await detect("x", { url: "https://s.example/?q={query}", word: "dune", options: {} });
  expect(r).toBeErr(expect.objectContaining({ code: "indexer_web_page", params: { host: "s.example" } }));
});
