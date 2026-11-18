import { afterAll, expect, test } from "bun:test";
import "../../test";
import { transmission } from "./transmission";

const asked: { fields: string[]; ids?: number[] }[] = [];
const listed = {
  id: 7,
  name: "Show.S01.1080p",
  hashString: "0123456789abcdef0123456789abcdef01234567",
  percentDone: 0.5,
  rateDownload: 1000,
  totalSize: 300,
  uploadRatio: 0,
  isFinished: false,
  status: 4,
  downloadDir: "/dl",
  files: [
    { name: "Show.S01.1080p/Show.S01E01.mkv", length: 200, bytesCompleted: 200 },
    { name: "Show.S01.1080p/Show.S01E02.mkv", length: 100, bytesCompleted: 25 },
  ],
};
const swarmed = {
  trackerStats: [
    { announce: "udp://tracker.example:1337/announce", lastAnnounceResult: "Success", lastAnnouncePeerCount: 40 },
    { announce: "http://new.example/announce", lastAnnounceResult: "", lastAnnouncePeerCount: 0 },
  ],
  peers: [
    { address: "10.0.0.2", port: 51413, clientName: "qBittorrent 5.0", progress: 1, rateToClient: 512, rateToPeer: 0 },
    { address: "2001:db8::1", port: 6881, clientName: "rqbit", progress: 0.2, rateToClient: 0, rateToPeer: 64 },
  ],
};
const server = Bun.serve({
  port: 0,
  fetch: async (req) => {
    const body: { arguments: { fields: string[]; ids?: number[] } } = await req.json();
    asked.push(body.arguments);
    const torrent = body.arguments.fields.includes("files") ? listed : swarmed;
    const torrents = body.arguments.ids?.includes(99) ? [] : [torrent];
    return Response.json({ result: "success", arguments: { torrents } });
  },
});
afterAll(() => server.stop(true));
const client = transmission({ url: `http://127.0.0.1:${server.port}` });

test("list: each file with its length and the bytes completed, without asking for peers or trackers", async () => {
  expect(await client.list()).toBeOk([
    expect.objectContaining({
      clientId: "7",
      files: [
        { path: "Show.S01.1080p/Show.S01E01.mkv", bytes: 200, doneBytes: 200 },
        { path: "Show.S01.1080p/Show.S01E02.mkv", bytes: 100, doneBytes: 25 },
      ],
    }),
  ]);
  expect(asked.at(-1)?.fields).not.toContain("peers");
  expect(asked.at(-1)?.fields).not.toContain("trackerStats");
});

test("swarm: one torrent's peers and trackers, an unannounced tracker without a status, a missing torrent an error", async () => {
  expect(await client.swarm?.("7")).toBeOk({
    peers: [
      { addr: "10.0.0.2:51413", client: "qBittorrent 5.0", rateDown: 512, rateUp: 0, progress: 1 },
      { addr: "[2001:db8::1]:6881", client: "rqbit", rateDown: 0, rateUp: 64, progress: 0.2 },
    ],
    trackers: [
      { url: "udp://tracker.example:1337/announce", status: "Success", peers: 40 },
      { url: "http://new.example/announce", status: undefined, peers: 0 },
    ],
  });
  expect(asked.at(-1)).toEqual({ ids: [7], fields: ["trackerStats", "peers"] });
  expect(await client.swarm?.("99")).toBeErr();
});
