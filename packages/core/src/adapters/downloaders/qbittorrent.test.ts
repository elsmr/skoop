import { afterAll, expect, test } from "bun:test";
import { torrentFor } from "../../test";
import { qbittorrent } from "./qbittorrent";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const routes: Record<string, unknown> = {
  "/api/v2/torrents/info": [
    {
      hash: HASH,
      name: "Show.S01.1080p",
      progress: 0.5,
      dlspeed: 1000,
      size: 300,
      ratio: 0,
      ratio_limit: -2,
      state: "downloading",
      save_path: "/dl",
    },
  ],
  "/api/v2/torrents/files": [
    { index: 0, name: "Show.S01.1080p/Show.S01E01.mkv", size: 200, progress: 1, priority: 1 },
    { index: 1, name: "Show.S01.1080p/Show.S01E02.mkv", size: 100, progress: 0.25, priority: 1 },
  ],
  "/api/v2/torrents/trackers": [
    { url: "** [DHT] **", status: 2, num_peers: 12, msg: "" },
    { url: "udp://tracker.example:1337/announce", status: 2, num_peers: 40, msg: "" },
    { url: "http://down.example/announce", status: 1, num_peers: -1, msg: "" },
  ],
  "/api/v2/sync/torrentPeers": {
    rid: 1,
    full_update: true,
    peers: {
      "10.0.0.2:51413": {
        client: "Transmission 4.0.5",
        downloaded: 2048,
        dl_speed: 512,
        up_speed: 0,
        progress: 1,
        ip: "10.0.0.2",
        port: 51413,
      },
    },
  },
};
const torrent = torrentFor("Paper.Moons.mkv", new Uint8Array(1_000));
const added: FormData[] = [];
const server = Bun.serve({
  port: 0,
  fetch: async (req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/get/1.torrent") return new Response(Buffer.from(torrent.bytes));
    if (pathname === "/api/v2/torrents/add") return (added.push(await req.formData()), new Response("Ok."));
    if (pathname === "/api/v2/auth/login") return new Response("Ok.", { headers: { "set-cookie": "SID=x; path=/" } });
    return pathname in routes ? Response.json(routes[pathname]) : new Response("no", { status: 404 });
  },
});
afterAll(() => server.stop(true));
const client = qbittorrent({ url: `http://127.0.0.1:${server.port}` });

test("list: each file with its size and the bytes its progress amounts to", async () => {
  expect(await client.list()).toBeOk([
    expect.objectContaining({
      clientId: HASH,
      downloadDir: "/dl",
      files: [
        { path: "Show.S01.1080p/Show.S01E01.mkv", bytes: 200, doneBytes: 200 },
        { path: "Show.S01.1080p/Show.S01E02.mkv", bytes: 100, doneBytes: 25 },
      ],
    }),
  ]);
});

test("swarm: connected peers and the real trackers with their status, the DHT row left out", async () => {
  expect(await client.swarm?.(HASH)).toBeOk({
    peers: [
      {
        addr: "10.0.0.2:51413",
        client: "Transmission 4.0.5",
        downloadedBytes: 2048,
        rateDown: 512,
        rateUp: 0,
        progress: 1,
      },
    ],
    trackers: [
      { url: "udp://tracker.example:1337/announce", status: "working", peers: 40 },
      { url: "http://down.example/announce", status: "not contacted", peers: undefined },
    ],
  });
});

test("add: a release with only a .torrent link goes over as the file, known by the hash in it", async () => {
  const url = `http://127.0.0.1:${server.port}/get/1.torrent`;
  expect(await client.add({ indexer: "x", title: "Paper Moons", url }, { seedRatio: 1 })).toBeOk(torrent.infoHash);
  const sent = added.pop();
  const file = sent?.get("torrents");
  expect(file instanceof File && Buffer.from(await file.arrayBuffer()).equals(Buffer.from(torrent.bytes))).toBe(true);
  expect(sent?.get("ratioLimit")).toBe("1");
});

test("add: a magnet's own hash is enough; a page where the .torrent should be is not one", async () => {
  const magnet = `magnet:?xt=urn:btih:${HASH.toUpperCase()}`;
  expect(await client.add({ indexer: "x", title: "A", magnet }, { seedRatio: 0 })).toBeOk(HASH);
  expect(added.pop()?.get("urls")).toBe(magnet);
  const url = `http://127.0.0.1:${server.port}/api/v2/torrents/info`;
  expect(await client.add({ indexer: "x", title: "A", url }, { seedRatio: 0 })).toBeErr(
    expect.objectContaining({ message: `what 127.0.0.1:${server.port} gave is not a torrent file` }),
  );
  expect(added).toEqual([]);
});
