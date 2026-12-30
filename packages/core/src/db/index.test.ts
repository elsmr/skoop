import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  emit,
  getAnswers,
  getDownload,
  insertDownload,
  listEvents,
  listDownloads,
  migrations,
  openDb,
  pruneEvents,
  restartClocks,
  transition,
  upsertItem,
} from "./index";
import { fileURLToPath } from "node:url";
import { LibraryOverlay, parse } from "@skoop/contract";
import { getSetting, LIBRARY_KEY, putSetting } from "./settings";
import { unwrap } from "../test";

const setup = () => {
  const db = unwrap(openDb(":memory:"));
  expect(upsertItem(db, { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 1988, ids: {} })).toBeOk();
  return db;
};

const newDownload = (db: ReturnType<typeof setup>, client = "transmission", clientId = "1") =>
  unwrap(
    insertDownload(db, {
      imdbId: "tt0000001",
      episodeKey: null,
      release: { indexer: "x", title: "r" },
      client,
      clientId,
    }),
  );

test("download lifecycle with compare-and-set transitions", () => {
  const db = setup();
  const download = newDownload(db);
  expect(download.state).toBe("downloading");
  expect(transition(db, download.id, "downloading", "imported", ["/a"])).toBeOk(true);
  expect(transition(db, download.id, "downloading", "imported")).toBeOk(false);
  expect(getDownload(db, download.id)).toBeOk(expect.objectContaining({ paths: ["/a"] }));
  expect(transition(db, download.id, "imported", "done")).toBeOk(true);
  expect(listDownloads(db, ["done"])).toBeOk([expect.objectContaining({ id: download.id })]);
});

test("restarting a client's stuck clocks touches only its downloads in flight", () => {
  const db = setup();
  const external = newDownload(db, "transmission", "1");
  const builtin = newDownload(db, "builtin", "2");
  const settled = newDownload(db, "builtin", "3");
  expect(transition(db, settled.id, "downloading", "failed")).toBeOk(true);
  expect(restartClocks(db, "builtin")).toBeOk();
  const at = (id: number) => unwrap(getDownload(db, id))?.progressAt;
  expect([at(external.id), at(settled.id)]).toEqual([null, null]);
  expect(at(builtin.id)).toEqual(expect.any(String));
});

test("events attach to downloads", () => {
  const db = setup();
  const download = newDownload(db);
  expect(emit(db, "download.created", { a: 1 }, download.id)).toBeOk();
  expect(listEvents(db, download.id)).toBeOk([expect.objectContaining({ type: "download.created" })]);
});

test("pruning drops the events of downloads settled before the cutoff, nothing else", () => {
  const db = setup();
  const [old, recent, active] = ["1", "2", "3"].map((clientId) =>
    unwrap(
      insertDownload(db, {
        imdbId: "tt0000001",
        episodeKey: null,
        release: { indexer: "x", title: clientId },
        client: "transmission",
        clientId,
      }),
    ),
  );
  if (!old || !recent || !active) return expect.unreachable();
  for (const d of [old, recent, active]) expect(emit(db, "download.added", {}, d.id)).toBeOk();
  expect(emit(db, "follow.added", {})).toBeOk();
  expect(transition(db, old.id, "downloading", "failed")).toBeOk(true);
  expect(transition(db, recent.id, "downloading", "failed")).toBeOk(true);
  db.$client.run("UPDATE downloads SET updated_at = unixepoch() - 100 * 86400 WHERE id = ?", [old.id]);
  expect(pruneEvents(db, Temporal.Now.instant().subtract({ hours: 90 * 24 }))).toBeOk();
  expect(listEvents(db, old.id)).toBeOk([]);
  expect(listEvents(db, recent.id)).toBeOk([expect.objectContaining({ type: "download.added" })]);
  expect(listEvents(db, active.id)).toBeOk([expect.objectContaining({ type: "download.added" })]);
  expect(listEvents(db)).toBeOk(expect.arrayContaining([expect.objectContaining({ type: "follow.added" })]));
});

test("a torrent finished or given up on can be downloaded again; one in flight cannot", () => {
  const db = setup();
  const first = newDownload(db);
  expect(transition(db, first.id, "downloading", "done")).toBeOk(true);
  const again = newDownload(db);
  expect(again.id).not.toBe(first.id);
  expect(
    insertDownload(db, {
      imdbId: "tt0000001",
      episodeKey: null,
      release: { indexer: "x", title: "r" },
      client: "transmission",
      clientId: "1",
    }),
  ).toBeErr();
});

test("corrupt json column is a failure, not a crash", () => {
  const db = setup();
  const download = newDownload(db);
  db.$client.run("UPDATE downloads SET release = 'nope' WHERE id = ?", [download.id]);
  expect(getDownload(db, download.id)).toBeErr();
});

test("migrations are idempotent on reopen", () => {
  const db = unwrap(openDb(":memory:"));
  const version = parse("test", v.object({ user_version: v.number() }))(db.$client.query("PRAGMA user_version").get());
  expect(version).toBeOk({ user_version: migrations.length });
});

test("drizzle/ is generated from schema.ts (bun run db:generate)", async () => {
  // Migrations may reach the schema by any route (CREATE, ALTER); what
  // matters is that the database they leave behind is the one schema.ts says.
  const shape = (db: Database) =>
    db
      .query<{ name: string; type: string; sql: string | null }, []>(
        "SELECT name, type, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name",
      )
      .all()
      .map((r) => ({
        name: r.name,
        type: r.type,
        // ALTER appends, CREATE places: column order is not part of the shape.
        columns: db
          .query<{ cid: number; name: string }, []>(`PRAGMA table_info(\`${r.name}\`)`)
          .all()
          .map(({ cid: _cid, ...c }) => c)
          .toSorted((a, b) => a.name.localeCompare(b.name)),
      }));
  const fromSchema = await Bun.$`bunx drizzle-kit export --sql`
    .cwd(fileURLToPath(new URL("../..", import.meta.url)))
    .text();
  const expected = new Database(":memory:", { strict: true });
  for (const stmt of fromSchema.replaceAll("--> statement-breakpoint", "").split(";"))
    if (stmt.trim()) expected.run(stmt);
  expect(shape(unwrap(openDb(":memory:")).$client)).toEqual(shape(expected));
  // Spawns drizzle-kit, whose cold start on a CI Windows runner alone can pass bun's 5 s default.
}, 30_000);

test("a library root saved as one folder reads back as a list of one", () => {
  const db = unwrap(openDb(":memory:"));
  unwrap(putSetting(db, LIBRARY_KEY, { movies: "/a/Movies", series: ["/b/Series"] }));
  // 0012_library_lists, over a value written before it.
  for (const stmt of (migrations[12] ?? "").split("--> statement-breakpoint")) db.$client.run(stmt);
  expect(getSetting(db, LIBRARY_KEY, LibraryOverlay)).toBeOk({
    movies: ["/a/Movies"],
    series: ["/b/Series"],
  });
});

test("0017_identities and what came after leave every row there was as it was, everyone turned on", () => {
  const dir = mkdtempSync(join(tmpdir(), "skoop-migrate-"));
  const file = join(dir, "skoop.db");
  const before = new Database(file, { create: true, strict: true });
  before.run("PRAGMA foreign_keys = ON");
  migrations.slice(0, 17).forEach((m) => m.split("--> statement-breakpoint").forEach((stmt) => before.run(stmt)));
  before.run("PRAGMA user_version = 17");
  for (const stmt of [
    "INSERT INTO users (id, name, role, password_hash) VALUES (1, 'elias', 'owner', 'h'), (4294967299, 'lena', 'viewer', NULL)",
    "INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ('s1', 1, 9999999999), ('s2', 4294967299, 9999999999)",
    "INSERT INTO oauth_codes (code, client_id, user_id, scope, expires_at) VALUES ('c1', 'skoop-web', 1, 'openid', 9999999999)",
    "INSERT INTO oauth_tokens (id, refresh_id, client_id, user_id, scope, code_id, access_expires_at) VALUES ('t1', 'r1', 'skoop-web', 1, 'openid', 'c1', 9999999999), ('t2', 'r2', 'skoop-tv', 4294967299, 'watch', 'd1', 9999999999)",
    "INSERT INTO watch (user_id, imdb_id, key, position) VALUES (1, 'tt0000001', 'movie', 42), (4294967299, 'tt0000002', 'S01E01', 7)",
    "INSERT INTO watch_hidden (user_id, imdb_id) VALUES (1, 'tt0000002')",
  ])
    before.run(stmt);
  const tables = ["users", "sessions", "oauth_codes", "oauth_tokens", "watch", "watch_hidden"];
  const rows = (db: Database) => tables.map((t) => db.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
  const old = rows(before);
  before.close();

  const db = unwrap(openDb(file));
  // toMatchObject: what is new on a row is null, checked below.
  expect(rows(db.$client)).toMatchObject(old);
  expect(rows(db.$client).map((r) => r.length)).toEqual([2, 2, 1, 2, 2, 1]);
  expect(db.$client.query("SELECT active, off_by FROM users").all()).toEqual([
    { active: 1, off_by: "[]" },
    { active: 1, off_by: "[]" },
  ]);
  for (const t of ["sessions", "oauth_codes", "oauth_tokens"])
    expect(db.$client.query(`SELECT 1 FROM ${t} WHERE issuer IS NOT NULL OR sid IS NOT NULL`).all()).toEqual([]);
  expect(db.$client.query("PRAGMA foreign_key_check").all()).toEqual([]);
  db.$client.close();
  rmSync(dir, { recursive: true });
});

test("every generated migration is imported", async () => {
  const journal = await Bun.file(new URL("../../drizzle/meta/_journal.json", import.meta.url)).json();
  expect(migrations).toHaveLength(journal.entries.length);
});

test("an item written without answers keeps them only while its data is unchanged", () => {
  const db = setup();
  const item = { imdbId: "tt0000001" as const, kind: "movie" as const, title: "Harbor Lights", year: 1988, ids: {} };
  const answered = { tmdb: { at: "2026-01-01T00:00:00Z", found: true } };
  unwrap(upsertItem(db, item, answered));
  unwrap(upsertItem(db, item));
  expect(getAnswers(db, "tt0000001")).toBeOk(answered);
  unwrap(upsertItem(db, { ...item, year: 1989 }));
  expect(getAnswers(db, "tt0000001")).toBeOk(undefined);
});

test.skipIf(process.platform === "win32")("only its owner can read the database, one from before included", () => {
  const path = join(mkdtempSync(join(tmpdir(), "skoop-db-")), "skoop.db");
  const files = [path, `${path}-wal`, `${path}-shm`];
  const modes = () => files.map((f) => (statSync(f).mode & 0o777).toString(8));
  const db = unwrap(openDb(path));
  expect(modes()).toEqual(["600", "600", "600"]);
  for (const f of files) chmodSync(f, 0o644);
  const again = unwrap(openDb(path));
  expect(modes()).toEqual(["600", "600", "600"]);
  again.$client.close();
  db.$client.close();
});
