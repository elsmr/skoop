import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { custom, type CustomIndexer, fill } from "./custom";
import "../../test";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const seen: string[] = [];

const serve = (body: string) => {
  const fake = (url: string | URL | Request) => {
    seen.push(url instanceof Request ? url.url : url.toString());
    return Promise.resolve(new Response(body, { status: 200 }));
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
};
afterEach(() => {
  mock.restore();
  seen.length = 0;
});

const base: CustomIndexer = {
  url: "https://indexer.example/s?q={query}&c={cat}",
  format: "json",
  kinds: ["movie", "series"],
  trackers: [],
};

test("json: paths, bare hash becomes a magnet, cat and query substituted", async () => {
  serve(
    JSON.stringify({
      data: { torrents: [{ name: "Harbor.Lights.2017.1080p", h: HASH, sz: "1.5 GiB", s: 12 }, { name: "no hash" }] },
    }),
  );
  const cfg: CustomIndexer = {
    ...base,
    cat: { movie: "201" },
    trackers: ["udp://t.example/announce"],
    items: "data.torrents",
    title: "name",
    hash: "h",
    size: "sz",
    seeders: "s",
  };
  const rs = (await custom("x", cfg).search("harbor lights", "movie"))._unsafeUnwrap();
  expect(seen[0]).toBe("https://indexer.example/s?q=harbor%20lights&c=201");
  expect(rs).toEqual([
    {
      indexer: "x",
      title: "Harbor.Lights.2017.1080p",
      infoHash: HASH,
      magnet: `magnet:?xt=urn:btih:${HASH}&dn=Harbor.Lights.2017.1080p&tr=udp%3A%2F%2Ft.example%2Fannounce`,
      url: undefined,
      sizeBytes: Math.round(1.5 * 1024 ** 3),
      seeders: 12,
    },
  ]);
});

test.each([
  ["https://s.example/keywords:{query}:category:{cat}:format:json/", "https://s.example/keywords:dune:format:json/"],
  ["https://s.example/category:{cat}:keywords:{query}/", "https://s.example/keywords:dune/"],
  ["https://s.example/category:{cat}/{query}/", "https://s.example/dune/"],
  ["https://s.example/search/{query}/{cat}/?page=1", "https://s.example/search/dune/?page=1"],
  ["http://s.example:8080/{query}-{cat}", "http://s.example:8080/dune-"],
  ["https://s.example/s?c={cat}&q={query}", "https://s.example/s?q=dune"],
  ["https://s.example/{query}?c={cat}", "https://s.example/dune"],
])("without a category its whole part is left out: %s", (url, asked) => {
  expect(fill({ url }, "dune", "movie")).toBe(asked);
});

test("json: top-level array with a magnet field", async () => {
  serve(JSON.stringify([{ title: "A", magnet: "magnet:?xt=urn:btih:abc" }]));
  const rs = (await custom("x", { ...base, magnet: "magnet" }).search("a", "series"))._unsafeUnwrap();
  expect(rs.map((r) => r.magnet)).toEqual(["magnet:?xt=urn:btih:abc"]);
});

test("rss: standard elements by default, named elements when mapped", async () => {
  serve(`<rss><channel>
<item><title>Std</title><enclosure url="http://x/a.torrent" length="1234"/></item>
<item><title>Named</title><x:infoHash>${HASH}</x:infoHash><x:size>700 MB</x:size><x:seeders>3</x:seeders></item>
</channel></rss>`);
  const plain = (await custom("x", { ...base, format: "rss" }).search("a", "movie"))._unsafeUnwrap();
  expect(plain.map((r) => [r.title, r.url, r.sizeBytes])).toEqual([["Std", "http://x/a.torrent", 1234]]);

  const mapped = (
    await custom("x", { ...base, format: "rss", hash: "x:infoHash", size: "x:size", seeders: "x:seeders" }).search(
      "a",
      "movie",
    )
  )._unsafeUnwrap();
  expect(mapped.map((r) => [r.title, r.infoHash, r.sizeBytes, r.seeders])).toEqual([
    ["Std", undefined, undefined, undefined],
    ["Named", HASH, 700e6, 3],
  ]);
});

test("rss: beside a .torrent the torznab infohash names it and makes no magnet; alone it is the magnet", async () => {
  const attr = `<torznab:attr name="infohash" value="${HASH}"/>`;
  serve(
    `<rss><item><title>A</title><enclosure url="http://x/a.torrent"/>${attr}</item><item><title>B</title>${attr}</item></rss>`,
  );
  const [a, b] = (await custom("x", { ...base, format: "rss" }).search("a", "movie"))._unsafeUnwrap();
  expect(a).toMatchObject({ url: "http://x/a.torrent", infoHash: HASH, magnet: undefined });
  expect(b).toMatchObject({ infoHash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}&dn=B` });
});

test("an error never repeats the address: the API key is in it", async () => {
  const fake = () => Promise.reject(new Error('ZlibError fetching "https://indexer.example/s?q=a&apikey=SECRET"'));
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
  const check = await custom("x", base).test();
  expect(check).toMatchObject({ ok: false, code: "indexer_unreachable" });
  expect(JSON.stringify(check)).not.toContain("SECRET");
});

test("a seeder count a site does not know is no count, not zero", async () => {
  const counts = ["12", 3, 0, "1,234", "", "N/A", -1, null];
  serve(JSON.stringify(counts.map((s) => ({ title: "A", h: HASH, s }))));
  const rs = (await custom("x", { ...base, hash: "h", seeders: "s" }).search("a", "movie"))._unsafeUnwrap();
  expect(rs.map((r) => r.seeders)).toEqual([12, 3, 0, 1234, undefined, undefined, undefined, undefined]);
});

test("kinds outside the list are not searched", async () => {
  serve("[]");
  const rs = (await custom("x", { ...base, kinds: ["movie"] }).search("a", "series"))._unsafeUnwrap();
  expect(rs).toEqual([]);
  expect(seen).toEqual([]);
});
