import { expect, test } from "bun:test";
import { openDb } from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import type { Download } from "@skoop/contract";
import { rowsOf } from "./downloads";

const db = unwrap(openDb(":memory:"));
const download: Download = {
  id: 1,
  imdbId: "tt0000013",
  episodeKey: "S01",
  state: "downloading",
  release: { indexer: "fake", title: "Tidewater.Hollow.S01.1080p.WEB-DL", magnet: "magnet:?xt=urn:btih:abc" },
  client: "builtin",
  clientId: "abc",
  paths: [],
  progressBytes: 0,
  progressAt: null,
  downloadDir: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};
const torrent = {
  clientId: "abc",
  name: "Tidewater.Hollow.S01",
  hash: "abc",
  progress: 0.5,
  ratio: 0,
  downloaded: false,
  seeded: false,
  downloadDir: "/downloads",
  files: [
    { path: "Tidewater.Hollow.S01/Tidewater.Hollow.S01E01.mkv", bytes: 100, doneBytes: 100, key: "S01E01" },
    { path: "Tidewater.Hollow.S01/Sample/sample.mkv", bytes: 10, doneBytes: 0 },
  ],
};

test("a row's torrent files carry their name, episode and bytes, not the folders they sit in", () => {
  const [row] = unwrap(rowsOf(db).rowsFor([{ download, torrent, subs: [], stream: true }]));
  expect(row?.torrent?.files).toEqual([
    { key: "S01E01", name: "Tidewater.Hollow.S01E01.mkv", bytes: 100, doneBytes: 100 },
    { name: "sample.mkv", bytes: 10, doneBytes: 0 },
  ]);
  expect(row?.torrent).toMatchObject({ progress: 0.5, downloadDir: "/downloads" });
  expect(row?.release).toEqual({ indexer: "fake", title: "Tidewater.Hollow.S01.1080p.WEB-DL" });
  expect(row?.subs).toEqual({ done: 0, pending: 0, failed: 0 });
});
