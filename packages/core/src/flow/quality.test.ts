import { expect, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { unwrap } from "../test";
import { qualityView, saveQuality } from "./quality";

const cfg = (quality: Record<string, unknown> = {}) =>
  unwrap(parseConfig({ library: { movies: "/m", series: "/s" }, quality }));

test("quality: builtin and config.toml ids, a locked default and base loops are refused", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const mine = cfg({ profiles: { mine: { base: "hd" } } });
  const refused = (code: string) => expect.objectContaining({ scope: "invalid", code });
  expect(saveQuality(cfg(), db, { profiles: { hd: { base: "hd" } } })).toBeErr(refused("profile_is_builtin"));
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
