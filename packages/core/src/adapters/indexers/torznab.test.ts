import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { torznab } from "./torznab";

const asked: string[] = [];
const serve = (body: string, status = 200) => {
  const fake = (url: string | URL | Request) => {
    asked.push(url instanceof Request ? url.url : url.toString());
    return Promise.resolve(new Response(body, { status }));
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
};
afterEach(() => {
  mock.restore();
  asked.length = 0;
});
const idx = torznab("x", { url: "https://nab.example/", api_key: "K" });

test("a test searches, so a wrong key shows", async () => {
  serve(`<rss><channel><item><title>A</title><enclosure url="https://nab.example/a.torrent"/></item></channel></rss>`);
  expect(await idx.test()).toEqual({ name: "x", ok: true, detail: '1 result for "1080p"' });
  expect(asked).toEqual(["https://nab.example/api?apikey=K&t=search&q=1080p"]);
  serve(`<?xml version="1.0"?><error code="100" description="Invalid API Key"/>`);
  expect(await idx.test()).toMatchObject({ ok: false, code: "indexer_said", params: { said: "Invalid API Key" } });
  serve("no", 403);
  expect(await idx.test()).toMatchObject({ ok: false, code: "indexer_refused", params: { status: 403 } });
});

test("a key the site repeats is not repeated on, however it was written", async () => {
  const other = torznab("x", { url: "https://nab.example", api_key: "Ab+c/dEf123==" });
  serve(`<error code="100" description="Wrong key Ab+c/dEf123== or Ab%2Bc%2FdEf123%3D%3D"/>`);
  expect(await other.test()).toMatchObject({ params: { said: "Wrong key *** or ***" } });
});

test("a page that opens with a great many comments is read at once", async () => {
  serve(`${"<!--x-->".repeat(5_000)}x`);
  const started = performance.now();
  expect(await idx.test()).toMatchObject({ ok: false });
  expect(performance.now() - started).toBeLessThan(1_000);
});

test("an answer that is not Torznab fails, an empty one is only worth a warning", async () => {
  serve("{}");
  expect(await idx.test()).toMatchObject({ ok: false, code: "indexer_not_understood" });
  serve("<rss><channel></channel></rss>");
  expect(await idx.test()).toMatchObject({ ok: "warn", code: "indexer_no_results" });
});
