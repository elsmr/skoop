import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { unwrap } from "../../test";
import { detect, guess } from "./detect";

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

// ---- an address without a search -------------------------------------------

const TITLES = ["Harbor.Lights.2017.1080p", "Paper.Moons.2019.1080p", "Sixteen.Below.2021.720p"];
const json = (titles: string[]) =>
  Response.json({ results: titles.map((title) => ({ title, info_hash: HASH, size: 1503238553 })) });
const rss = (titles: string[]) =>
  new Response(
    `<rss><channel>${titles.map((t) => `<item><title>${t}</title><enclosure url="https://s.example/${t}.torrent"/></item>`).join("")}</channel></rss>`,
  );
// Searches by `key`; without it, the latest list.
const site =
  (key: string | undefined, answer: (titles: string[]) => Response, latest = TITLES) =>
  ({ searchParams }: URL) => {
    const word = key === undefined ? null : searchParams.get(key);
    return answer(word === null ? latest : latest.filter((t) => t.includes(word)));
  };
const guessing = async (respond: (url: URL) => Response | Promise<Response>, start = "https://s.example/api?") => {
  const asked: string[] = [];
  const fake = async (url: string | URL | Request) => {
    const at = new URL(url instanceof Request ? url.url : url);
    asked.push(at.href);
    return respond(at);
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
  const urls = ["q", "query", "search"].map((k) => `${start}${k}={query}`);
  return { found: await guess("x", { urls, word: "1080p", options: {} }), asked };
};

test.each([
  ["q", "json", json, 2],
  ["query", "json", json, 3],
  ["search", "json", json, 4],
  ["q", "rss", rss, 2],
  ["query", "rss", rss, 3],
  ["search", "rss", rss, 4],
] as const)("a site that searches by %s, in %s", async (key, format, answer, requests) => {
  // Mostly 720p, so a list that is not searched shows it by its titles.
  const latest = [...TITLES, "Orbital.Decay.720p", "Quiet.Signal.S01.720p"];
  const { found, asked } = await guessing(site(key, answer, latest));
  expect(unwrap(found)).toMatchObject({
    spec: { url: `https://s.example/api?${key}={query}`, format },
    releases: [{ title: TITLES[0] }, { title: TITLES[1] }],
  });
  expect(asked).toHaveLength(requests);
});

test("the parameters already there stay", async () => {
  const start = "https://s.example/api?sort=new&cat=1&";
  const { found, asked } = await guessing(site("query", json), start);
  expect(unwrap(found).spec).toMatchObject({ url: `${start}query={query}` });
  expect(asked.every((url) => url.startsWith(start))).toBe(true);
});

test.each([
  ["JSON", json, TITLES],
  ["RSS", rss, TITLES],
  ["JSON, all of it 1080p", json, TITLES.slice(0, 2)],
  ["RSS, all of it 1080p", rss, TITLES.slice(0, 2)],
  ["nothing at all", json, []],
])("a site that ignores them all has no search: %s", async (_, answer, latest) => {
  const { found, asked } = await guessing(site(undefined, answer, latest));
  expect(found).toBeErr(expect.objectContaining({ code: "indexer_no_query" }));
  expect(asked.length).toBeLessThanOrEqual(6);
});

test("a site that wants its own parameter, or says nothing found with a 404, is still found", async () => {
  const { found } = await guessing((url) => {
    const word = url.searchParams.get("search");
    return word === null
      ? new Response("search is required", { status: 400 })
      : word === "1080p"
        ? json(TITLES.slice(0, 2))
        : new Response("", { status: 404 });
  });
  expect(unwrap(found).spec).toMatchObject({ url: "https://s.example/api?search={query}" });
});

test.each([
  [401, "indexer_refused"],
  [403, "indexer_refused"],
  [429, "indexer_http"],
  [503, "indexer_http"],
])("a %i ends the guessing after one request", async (status, code) => {
  const { found, asked } = await guessing(() => new Response("", { status }));
  expect(found).toBeErr(expect.objectContaining({ code }));
  expect(asked).toHaveLength(1);
});

test("a dead host ends the guessing after one request", async () => {
  const { found, asked } = await guessing(() => Promise.reject(new Error("refused")));
  expect(found).toBeErr(expect.objectContaining({ code: "indexer_unreachable" }));
  expect(asked).toHaveLength(1);
});

test("a refusal of the nonsense word is no proof", async () => {
  const { found, asked } = await guessing((url) =>
    url.searchParams.get("q") === "1080p" ? json(TITLES) : new Response("", { status: 429 }),
  );
  expect(found).toBeErr(expect.objectContaining({ code: "indexer_http" }));
  expect(asked).toHaveLength(2);
});
