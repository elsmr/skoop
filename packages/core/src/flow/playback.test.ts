import { expect, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { unwrap } from "../test";
import { playbackView, savePlayback } from "./playback";

const cfg = (playback: Record<string, boolean> = {}) =>
  unwrap(parseConfig({ library: { movies: ["/m"], series: ["/s"] }, playback }));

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
