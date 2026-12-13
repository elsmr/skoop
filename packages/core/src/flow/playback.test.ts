import { expect, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { CLIENTS_KEY, putSetting } from "../db/settings";
import { unwrap } from "../test";
import { playbackView, savePlayback } from "./playback";

const cfg = (playback: Record<string, boolean> = {}, clients: Record<string, unknown> = {}) =>
  unwrap(parseConfig({ library: { movies: ["/m"], series: ["/s"] }, playback, clients }));
const transmission = { url: "http://127.0.0.1:9091" };

test("playback: on by default, the web turns it off, config.toml locks it either way", () => {
  const db = unwrap(openDb(":memory:"));
  expect(playbackView(cfg(), db)).toBeOk({ streamWhileDownloading: true, source: "default" });
  expect(savePlayback(cfg(), db, { stream_while_downloading: false })).toBeOk({
    streamWhileDownloading: false,
    source: "web",
  });
  expect(playbackView(cfg({ stream_while_downloading: true }), db)).toBeOk({
    streamWhileDownloading: true,
    source: "config",
  });
  expect(savePlayback(cfg({ stream_while_downloading: true }), db, { stream_while_downloading: false })).toBeErr();
});

test("playback: with an external client set in config.toml or the web, it is off until someone turns it on", () => {
  const db = unwrap(openDb(":memory:"));
  expect(playbackView(cfg({}, { transmission }), db)).toBeOk({ streamWhileDownloading: false, source: "default" });
  expect(playbackView(cfg({ stream_while_downloading: true }, { transmission }), db)).toBeOk({
    streamWhileDownloading: true,
    source: "config",
  });
  unwrap(putSetting(db, CLIENTS_KEY, { kind: "qbittorrent", ...transmission }));
  expect(playbackView(cfg(), db)).toBeOk({ streamWhileDownloading: false, source: "default" });
  expect(savePlayback(cfg(), db, { stream_while_downloading: true })).toBeOk({
    streamWhileDownloading: true,
    source: "web",
  });
});
