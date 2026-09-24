import { expect, test } from "bun:test";
import * as v from "valibot";
import { openDb } from "./index";
import { Trackers } from "@skoop/contract";
import {
  deleteIndexer,
  deleteSetting,
  getSetting,
  listIndexers,
  putIndexer,
  putSetting,
  setIndexerEnabled,
} from "./settings";

const fresh = () => openDb(":memory:")._unsafeUnwrap();

test("indexers: upsert by name, toggle, delete", () => {
  const db = fresh();
  const spec = {
    kind: "custom" as const,
    url: "https://x/?q={query}",
    format: "json" as const,
    kinds: ["movie" as const],
    trackers: [],
  };
  expect(putIndexer(db, "x", spec)._unsafeUnwrap()).toMatchObject({ name: "x", enabled: true, spec });
  expect(putIndexer(db, "x", { ...spec, items: "results" })._unsafeUnwrap().spec).toMatchObject({ items: "results" });
  expect(setIndexerEnabled(db, "x", false)._unsafeUnwrap()?.enabled).toBe(false);
  expect(listIndexers(db)._unsafeUnwrap()).toHaveLength(1);
  expect(deleteIndexer(db, "x")._unsafeUnwrap()).toBe(true);
  expect(deleteIndexer(db, "x")._unsafeUnwrap()).toBe(false);
});

test("settings: a value that fails its schema reads as unset", () => {
  const db = fresh();
  expect(getSetting(db, "trackers", Trackers)._unsafeUnwrap()).toBeUndefined();
  putSetting(db, "trackers", ["udp://t.example:6969/announce"])._unsafeUnwrap();
  expect(getSetting(db, "trackers", Trackers)._unsafeUnwrap()).toEqual(["udp://t.example:6969/announce"]);
  putSetting(db, "trackers", ["not a url"])._unsafeUnwrap();
  expect(getSetting(db, "trackers", Trackers)._unsafeUnwrap()).toBeUndefined();
  expect(getSetting(db, "trackers", v.array(v.string()))._unsafeUnwrap()).toEqual(["not a url"]);
  deleteSetting(db, "trackers")._unsafeUnwrap();
  expect(getSetting(db, "trackers", v.unknown())._unsafeUnwrap()).toBeUndefined();
});
