import { expect, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { putSetting, TRACKERS_KEY } from "../db/settings";
import { unwrap } from "../test";
import { defaultTrackers } from "./indexers";

test("trackers: a list in config.toml locks out the saved one", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const cfg = (trackers: string[]) =>
    unwrap(parseConfig({ library: { movies: "/m", series: "/s" }, indexers: { trackers } }));
  putSetting(db, TRACKERS_KEY, ["udp://web.example/announce"])._unsafeUnwrap();
  expect(defaultTrackers(cfg([]), db)._unsafeUnwrap()).toEqual(["udp://web.example/announce"]);
  expect(defaultTrackers(cfg(["udp://cfg.example/announce"]), db)._unsafeUnwrap()).toEqual([
    "udp://cfg.example/announce",
  ]);
});
