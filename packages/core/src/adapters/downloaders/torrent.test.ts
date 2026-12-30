import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { torrentFor } from "../../test";
import { fetchTorrent, hexOf, infoHashOf, MAX_BYTES } from "./torrent";

const { bytes, infoHash } = torrentFor(
  "Quiet.Signal.S01",
  [
    { path: "a.mkv", data: new Uint8Array(10) },
    { path: "b.mkv", data: new Uint8Array(20) },
  ],
  "https://tracker.example/announce",
);
const buf = (text: string) => Buffer.from(text, "latin1");

test("the info hash of a torrent, whatever surrounds its info", () => {
  expect(infoHashOf(Buffer.from(bytes))).toBe(infoHash);
  const [, info = ""] = Buffer.from(bytes).toString("latin1").split("4:info");
  const around = buf(`d7:comment6:4:info8:url-listl1:ali-5eee4:info${info}`);
  expect(infoHashOf(around)).toBe(infoHash);
});

test.each([
  ["nothing", ""],
  ["a web page", "<!doctype html><title>Sign in</title>"],
  ["no info", "d8:announce1:ae"],
  ["info that is not a dictionary", "d4:info6:piecese"],
  ["a piece length of zero", `d4:infod6:lengthi1e4:name1:a12:piece lengthi0e6:pieces20:${"x".repeat(20)}ee`],
  ["a v2-only info", "d4:infod12:meta versioni2eee"],
  ["cut short", Buffer.from(bytes).subarray(0, -20).toString("latin1")],
  ["a string longer than the file", "d4:info999999999:x"],
  ["a number without end", "d4:infoi1"],
  ["a dictionary without end", "d4:infod6:pieces1:x"],
  ["a stray end", "de4:info"],
  ["very deep nesting", `d1:a${"l".repeat(3_000_000)}`],
  // rqbit reads the whole file, so what follows `info` counts as well.
  [
    "nesting after info that crashes rqbit",
    `${Buffer.from(bytes).toString("latin1").slice(0, -1)}2:zz${"l".repeat(10_000)}${"e".repeat(10_000)}e`,
  ],
])("not a torrent: %s", (_, text) => {
  expect(infoHashOf(buf(text))).toBeUndefined();
});

const serve = (answer: () => Promise<Response>) =>
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(answer, { preconnect: fetch.preconnect }));
afterEach(() => mock.restore());
const get = () => fetchTorrent("builtin", "https://s.example/get?passkey=SECRET");

test("a hash in base32 is the same in hex", () => {
  expect(hexOf("aerukz4jvpg66ajdivtytk6n54asgrlh")).toBe("0123456789abcdef0123456789abcdef01234567");
  expect(hexOf(infoHash)).toBe(infoHash);
  expect(hexOf("../../etc/passwd")).toBeUndefined();
});

test.each(["0:", "i0e"])("a file made to be slow to read is read at once: %s", (value) => {
  const started = performance.now();
  expect(infoHashOf(buf(`d1:al${value.repeat(MAX_BYTES / value.length)}`))).toBeUndefined();
  expect(performance.now() - started).toBeLessThan(2_000);
});

test("a link that redirects is followed, to the file or to a magnet", async () => {
  const hops: Record<string, string> = { "/get": "/file", "/file": "https://cdn.example/a" };
  const serveHops = (last: Response) => {
    const answer = (url: string | URL | Request) => {
      const to = hops[new URL(url instanceof Request ? url.url : url).pathname];
      return Promise.resolve(to ? new Response(null, { status: 302, headers: { location: to } }) : last);
    };
    spyOn(globalThis, "fetch").mockImplementation(Object.assign(answer, { preconnect: fetch.preconnect }));
  };
  serveHops(new Response(Buffer.from(bytes)));
  expect(await get()).toBeOk(expect.objectContaining({ infoHash }));
  const magnet = `magnet:?xt=urn:btih:${infoHash.toUpperCase()}`;
  serveHops(new Response(null, { status: 301, headers: { location: magnet } }));
  expect(await get()).toBeOk({ infoHash, source: magnet });
  serveHops(new Response(null, { status: 302, headers: { location: "https://s.example/get" } }));
  expect(await get()).toBeErr(expect.objectContaining({ message: expect.stringContaining("redirects without end") }));
});

test.each(["file:///etc/hosts", "/relative.torrent", "ftp://s.example/a.torrent"])(
  "only a web address is fetched: %s",
  async (link) => {
    expect(await fetchTorrent("builtin", link)).toBeErr(
      expect.objectContaining({ message: "the .torrent link is not a web address" }),
    );
  },
);

test("too large is given up on while it arrives, though it announces no length", async () => {
  const pulled = { bytes: 0 };
  serve(() => {
    const body = new ReadableStream<Uint8Array>({
      pull: (c) => {
        pulled.bytes += 1024 * 1024;
        c.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    return Promise.resolve(new Response(body));
  });
  expect(await get()).toBeErr(
    expect.objectContaining({ message: "could not get the .torrent from s.example: over 20 MB" }),
  );
  expect(pulled.bytes).toBeLessThan(MAX_BYTES * 1.5);
});

test.each<[string, () => Promise<Response>]>([
  ["could not get the .torrent from s.example: HTTP 404", () => Promise.resolve(new Response("", { status: 404 }))],
  [
    "could not get the .torrent from s.example: no answer",
    () => Promise.reject(new Error('ZlibError fetching "https://s.example/get?passkey=SECRET"')),
  ],
  ["what s.example gave is not a torrent file", () => Promise.resolve(new Response(null, { status: 204 }))],
  ["what s.example gave is not a torrent file", () => Promise.resolve(new Response("<html></html>"))],
])("says why, and never the passkey: %s", async (message, answer) => {
  serve(answer);
  const r = await get();
  expect(r).toBeErr(expect.objectContaining({ message }));
  expect(JSON.stringify(r)).not.toContain("SECRET");
});
