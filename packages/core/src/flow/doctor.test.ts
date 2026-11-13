import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { unwrap } from "../test";
import { collectChecks } from "./doctor";

const run = async (enrich: Record<string, unknown>) => {
  const dir = await mkdtemp(`${tmpdir()}/skoop-doctor-`);
  const config = unwrap(parseConfig({ library: { movies: dir, series: dir }, enrich }));
  const checks = unwrap(
    await collectChecks({ config, db: unwrap(openDb(":memory:")), daemonUp: false, remote: false }),
  );
  return checks.find((c) => c.name === "subtitles");
};

test("subtitles: a warning when languages are wanted but no provider can fetch them", async () => {
  expect(await run({})).toMatchObject({ ok: "warn", group: "media" });
  expect(await run({ subtitles: { languages: [] } })).toBeUndefined();
  expect(await run({ subtitles: { subdl: { api_key: "k" } } })).toBeUndefined();
});
