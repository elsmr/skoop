import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Db,
  createUser,
  getUserByName,
  hashPassword,
  linkIdentity,
  listEvents,
  openDb,
  verifyPassword,
} from "@skoop/core";
import type { Role } from "@skoop/contract";

const homes: string[] = [];
afterAll(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

// SQLite lets go of the file only once the statements are collected too: until then
// another process can find it locked, and Windows deletes no open file.
const close = (db: Db) => {
  db.$client.close();
  Bun.gc(true);
};

// `at`: the issuer of a provider they have an account at.
type Seeded = { name: string; role: Role; passwordHash?: string; at?: string };
const ELIAS: Seeded = { name: "elias", role: "owner" };
// Typed at a terminal, each answer once its question is there.
type Typed = [question: string, answer: string][];

// A process of its own: the paths are fixed at import, and in this one they are the real install's.
const skoop = async (users: Seeded[], argv: string[], typed?: Typed, more = "") => {
  const home = mkdtempSync(join(tmpdir(), "skoop-claim-"));
  homes.push(home);
  const file = join(home, "skoop.db");
  const db = openDb(file)._unsafeUnwrap();
  users.forEach(({ at, ...u }) => {
    const user = createUser(db, u)._unsafeUnwrap();
    if (at) linkIdentity(db, user.id, { issuer: at, subject: "s", name: `${u.name}.there` })._unsafeUnwrap();
  });
  close(db);
  // Port 1: `status` must not find a daemon that runs on this machine.
  await Bun.write(
    join(home, "config.toml"),
    `[library]\nmovies = ${JSON.stringify(join(home, "m"))}\nseries = ${JSON.stringify(join(home, "s"))}\n[daemon]\nlisten = "127.0.0.1:1"\n${more}`,
  );
  await Bun.write(join(home, "setup.code"), "ABCDEFGH\n");
  const { SKOOP_CONFIG_DIR: _c, SKOOP_DATA_DIR: _d, ...rest } = process.env;
  const cmd = [process.execPath, join(import.meta.dir, "main.ts"), ...argv];
  const env = { ...rest, SKOOP_HOME: home, NO_COLOR: "1" };
  const after = () => openDb(file)._unsafeUnwrap();
  if (!typed) {
    const p = Bun.spawn(cmd, { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ]);
    return { code, text: out + err, after };
  }
  const screen = { text: "", next: 0 };
  const p = Bun.spawn(cmd, {
    env,
    terminal: {
      cols: 200,
      data: (terminal, bytes) => {
        screen.text += new TextDecoder().decode(bytes);
        const [question, answer] = typed[screen.next] ?? [];
        if (question === undefined || !screen.text.includes(question)) return;
        screen.next++;
        terminal.write(`${answer}\r`);
      },
    },
  });
  const code = await p.exited;
  p.terminal?.close();
  return { code, text: screen.text, after };
};

test("claim: an install with users but no owner shows its setup code", async () => {
  const r = await skoop([{ name: "lena", role: "viewer" }], ["claim"]);
  expect(r.text).toContain("ABCD-EFGH");
  expect(r.code).toBe(0);
});

const HOUSE: Seeded[] = [
  { name: "lena", role: "viewer" },
  { name: "omar", role: "manager" },
  { name: "elias", role: "owner" },
  // Signs in at the provider: no password.
  { name: "ines", role: "owner" },
];

test("claim: with an owner, says who they are and how one of them gets back in", async () => {
  const one = await skoop(HOUSE.slice(0, 3), ["claim"]);
  expect(one.text).toContain("already claimed: elias is the owner");
  expect(one.text).toContain("skoop claim elias");
  expect(one.code).not.toBe(0);
  expect((await skoop(HOUSE, ["claim"])).text).toContain("already claimed: elias and ines are the owners");
});

test("claim <owner>: a new password, typed twice at a terminal, never shown, for one without a password too", async () => {
  for (const name of ["elias", "ines"]) {
    const typed: Typed = [
      ["New password", "correct horse"],
      ["Once more", "correct horse"],
    ];
    const r = await skoop(HOUSE, ["claim", name], typed);
    expect([r.code, r.text]).toEqual([0, expect.stringContaining(`${name} has a new password`)]);
    expect(r.text).not.toContain("correct horse");
    expect(r.text).not.toContain("still signs");
    const db = r.after();
    const hash = getUserByName(db, name)._unsafeUnwrap()?.passwordHash ?? "";
    expect(await verifyPassword("correct horse", hash)).toBe(true);
    expect(listEvents(db)._unsafeUnwrap()).toMatchObject([{ type: "owner.password_reset", payload: { name } }]);
    close(db);
  }
}, 20_000);

test("claim <owner>: says that an account at the provider still signs them in, and which", async () => {
  const oidc = '[auth.oidc]\nissuer = "https://id.example"\nname = "Halden ID"\nclient_id = "x"\nclient_secret = "y"\n';
  const typed: Typed = [
    ["New password", "correct horse"],
    ["Once more", "correct horse"],
  ];
  const r = await skoop([{ ...ELIAS, at: "https://id.example" }], ["claim", "elias"], typed, oidc);
  expect([r.code, r.text]).toEqual([
    0,
    expect.stringContaining('The Halden ID account "elias.there" still signs them in too'),
  ]);
  expect(r.text).toMatch(/unlink it .*and remove TVs and apps/);
}, 20_000);

test("claim <name>: nobody but an owner, and no new one, terminal or not", async () => {
  for (const name of ["lena", "omar", "Elias", "nobody"]) {
    const r = await skoop(HOUSE, ["claim", name], []);
    expect([name, r.code]).toEqual([name, 1]);
    expect(r.text).toContain(`${name} is not an owner`);
    const db = r.after();
    expect(getUserByName(db, name)._unsafeUnwrap()?.passwordHash ?? null).toBeNull();
    expect(getUserByName(db, "nobody")._unsafeUnwrap()).toBeUndefined();
    close(db);
  }
}, 20_000);

test("claim <owner> without a terminal changes nothing and asks for one", async () => {
  const passwordHash = await hashPassword("the old one");
  const r = await skoop([{ name: "elias", role: "owner", passwordHash }], ["claim", "elias"]);
  // Not 0: a script would take a stolen account for closed.
  expect([r.code, r.text]).toEqual([1, expect.stringContaining("run this in a terminal")]);
  const db = r.after();
  expect(getUserByName(db, "elias")._unsafeUnwrap()?.passwordHash).toBe(passwordHash);
  close(db);
});

test("status: an install with users but no owner says how to claim it", async () => {
  expect((await skoop([{ name: "lena", role: "viewer" }], ["status"])).text).toContain("no owner yet");
});
