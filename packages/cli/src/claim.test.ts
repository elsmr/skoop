import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUser, openDb } from "@skoop/core";
import type { Role } from "@skoop/contract";

const homes: string[] = [];
afterAll(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

// A process of its own: the paths are fixed at import, and in this one they are the real install's.
const skoop = async (users: { name: string; role: Role }[], ...argv: string[]) => {
  const home = mkdtempSync(join(tmpdir(), "skoop-claim-"));
  homes.push(home);
  const db = openDb(join(home, "skoop.db"))._unsafeUnwrap();
  users.forEach((u) => createUser(db, u)._unsafeUnwrap());
  db.$client.close();
  // Port 1: `status` must not find a daemon that runs on this machine.
  await Bun.write(
    join(home, "config.toml"),
    `[library]\nmovies = "${home}/m"\nseries = "${home}/s"\n[daemon]\nlisten = "127.0.0.1:1"\n`,
  );
  await Bun.write(join(home, "setup.code"), "ABCDEFGH\n");
  const { SKOOP_CONFIG_DIR: _c, SKOOP_DATA_DIR: _d, ...env } = process.env;
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts"), ...argv], {
    env: { ...env, SKOOP_HOME: home, NO_COLOR: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, text: out + err };
};

test("claim: an install with users but no owner shows its setup code", async () => {
  const r = await skoop([{ name: "lena", role: "viewer" }], "claim");
  expect(r.text).toContain("ABCD-EFGH");
  expect(r.code).toBe(0);
});

test("claim: refuses once there is an owner, and names them", async () => {
  const r = await skoop(
    [
      { name: "lena", role: "viewer" },
      { name: "elias", role: "owner" },
    ],
    "claim",
  );
  expect(r.text).toContain("already claimed: elias is the owner");
  expect(r.code).not.toBe(0);
});

test("status: an install with users but no owner says how to claim it", async () => {
  expect((await skoop([{ name: "lena", role: "viewer" }], "status")).text).toContain("no owner yet");
});
