import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { unwrap } from "../test";
import { collectChecks } from "./doctor";

const run = async (enrich: Record<string, unknown>, auth?: Record<string, unknown>, name = "subtitles") => {
  const dir = await mkdtemp(`${tmpdir()}/skoop-doctor-`);
  const config = unwrap(parseConfig({ library: { movies: dir, series: dir }, enrich, auth }));
  const checks = unwrap(
    await collectChecks({ config, db: unwrap(openDb(":memory:")), daemonUp: false, remote: false }),
  );
  return checks.find((c) => c.name === name);
};

test("subtitles: a warning when languages are wanted but no provider can fetch them", async () => {
  expect(await run({})).toMatchObject({ ok: "warn", group: "media" });
  expect(await run({ subtitles: { languages: [] } })).toBeUndefined();
  expect(await run({ subtitles: { subdl: { api_key: "k" } } })).toBeUndefined();
});

afterEach(() => {
  setSystemTime();
});
test("scim token: a warning from 30 days before its last day, a failure after it", async () => {
  const oidc = { issuer: "https://id.example", client_id: "x", client_secret: "y", name: "Halden ID" };
  const scim = { token: "t".repeat(32), token_expires: "2027-05-31" };
  const on = async (day: string) => {
    setSystemTime(new Date(day));
    return (await run({}, { oidc, scim }, "scim token"))?.ok;
  };
  expect(await on("2027-04-30T23:59:59Z")).toBe(true);
  expect([await on("2027-05-01T00:00:00Z"), await on("2027-05-31T23:59:59Z")]).toEqual(["warn", "warn"]);
  expect(await on("2027-06-01T00:00:00Z")).toBe(false);
  expect(await run({}, { oidc, scim }, "scim token")).toMatchObject({ detail: expect.stringContaining("Halden ID") });
  expect(await run({}, { oidc }, "scim token")).toBeUndefined();
});
