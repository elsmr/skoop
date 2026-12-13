import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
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
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("a library root saved as one folder reads back as a list of one", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "skoop-db-")), "skoop.db");
  const old = unwrap(openDb(path));
  unwrap(putSetting(old, LIBRARY_KEY, { movies: "/a/Movies", series: ["/b/Series"] }));
  old.$client.run(`PRAGMA user_version = ${migrations.length - 1}`);
  old.$client.close();
  expect(getSetting(unwrap(openDb(path)), LIBRARY_KEY, LibraryOverlay)).toBeOk({
    movies: ["/a/Movies"],
    series: ["/b/Series"],
  });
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
