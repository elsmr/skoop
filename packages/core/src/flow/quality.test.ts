import { expect, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { unwrap } from "../test";
import { resolveProfile, score } from "../vocabulary/quality";
import { effectiveQuality, qualityView, saveQuality } from "./quality";

const cfg = (quality: Record<string, unknown> = {}) =>
  unwrap(parseConfig({ library: { movies: "/m", series: "/s" }, quality }));

test("quality: config.toml ids, a locked default and base loops are refused", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const mine = cfg({ profiles: { mine: { base: "hd" } } });
  const refused = (code: string) => expect.objectContaining({ scope: "invalid", code });
  expect(saveQuality(mine, db, { profiles: { mine: { base: "hd" } } })).toBeErr(refused("profile_from_config_named"));
  expect(saveQuality(cfg({ profile: "hd" }), db, { profile: "uhd", profiles: {} })).toBeErr(
    refused("profile_from_config"),
  );
  expect(saveQuality(cfg(), db, { profiles: { a: { base: "b" }, b: { base: "a" } } })).toBeErr(
    refused("profile_unresolved"),
  );
  expect(saveQuality(cfg(), db, { profile: "web", profiles: { web: { base: "hd" } } })).toBeOk(
    expect.objectContaining({ default: { name: "web", source: "web" } }),
  );
  expect(qualityView(cfg(), db)).toBeOk(expect.objectContaining({ default: { name: "web", source: "web" } }));
});

test("a built-in profile saved here takes its own place, and is back once that is removed", () => {
  const db = unwrap(openDb(":memory:"));
  const hd = () => unwrap(qualityView(cfg(), db)).profiles.filter((p) => p.id === "hd");
  const before = hd();
  expect(before).toMatchObject([{ source: "builtin", builtin: true, rules: { min_seeders: 5 } }]);
  unwrap(saveQuality(cfg(), db, { profiles: { hd: { min_seeders: 1 } } }));
  expect(hd()).toEqual([
    expect.objectContaining({
      label: "1080p",
      source: "web",
      builtin: true,
      rules: expect.objectContaining({ min_seeders: 1, resolutions: ["1080p", "2160p", "720p"] }),
    }),
  ]);
  unwrap(saveQuality(cfg(), db, { profiles: {} }));
  expect(hd()).toEqual(before);
});

test("a profile's advanced rules are used when picking; numbers nothing could meet are refused", () => {
  const db = unwrap(openDb(":memory:"));
  const mine = {
    base: "hd",
    audio: ["nl"],
    reject: ["yify"],
    min_seeders: 20,
    bitrate: { "1080p": { min: 4, max: 10 } },
  };
  unwrap(saveQuality(cfg(), db, { profile: "mine", profiles: { mine } }));
  const { quality, profiles } = unwrap(effectiveQuality(cfg(), db));
  const { profile } = resolveProfile(quality, profiles, "movie");
  const pick = (tag: string, mbps: number, seeders: number) =>
    profile &&
    score({
      profile,
      minutes: 100,
      release: {
        indexer: "t",
        title: `Harbor.Lights.2017.1080p.WEB.x265${tag}`,
        sizeBytes: (mbps * 1e6 * 6000) / 8,
        seeders,
      },
    });
  expect(pick("", 8, 50)?.rejected).toBeUndefined();
  expect(pick(".YIFY", 8, 50)?.rejected).toMatch(/yify/);
  expect(pick("", 8, 19)?.rejected).toMatch(/seeders/);
  expect(pick("", 3, 50)?.rejected).toMatch(/Mbps/);
  expect(pick("", 11, 50)?.rejected).toMatch(/Mbps/);
  expect(profile?.audio).toEqual(["nl"]);
  const refused = expect.objectContaining({ code: "profile_numbers", params: { name: "mine" } });
  for (const wrong of [{ min_seeders: -1 }, { bitrate: { "1080p": { min: 5, max: 5 } } }])
    expect(saveQuality(cfg(), db, { profiles: { mine: wrong } })).toBeErr(refused);
});

test("what config.toml sets over every profile is named", () => {
  const db = unwrap(openDb(":memory:"));
  expect(unwrap(qualityView(cfg({ profile: "hd" }), db)).over).toEqual([]);
  expect(unwrap(qualityView(cfg({ audio: ["nl"], movie: { min_seeders: 1 } }), db)).over).toEqual(["audio", "movie"]);
});
