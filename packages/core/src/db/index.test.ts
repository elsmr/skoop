import { expect, test } from "bun:test";
import * as v from "valibot";
import { emit, getJob, insertJob, listEvents, listJobs, migrations, openDb, transition, upsertItem } from "./index";
import { parse } from "../result";
import { unwrap } from "../test";

const setup = () => {
  const db = unwrap(openDb(":memory:"));
  expect(upsertItem(db, { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 1988, ids: {} })).toBeOk();
  return db;
};

const newJob = (db: ReturnType<typeof setup>) =>
  unwrap(
    insertJob(db, {
      imdbId: "tt0000001",
      episodeKey: null,
      release: { indexer: "x", title: "r" },
      client: "transmission",
      clientId: "1",
    }),
  );

test("job lifecycle with compare-and-set transitions", () => {
  const db = setup();
  const job = newJob(db);
  expect(job.state).toBe("downloading");
  expect(transition(db, job.id, "downloading", "imported", ["/a"])).toBeOk(true);
  expect(transition(db, job.id, "downloading", "imported")).toBeOk(false);
  expect(getJob(db, job.id)).toBeOk(expect.objectContaining({ paths: ["/a"] }));
  expect(transition(db, job.id, "imported", "done")).toBeOk(true);
  expect(listJobs(db, ["done"])).toBeOk([expect.objectContaining({ id: job.id })]);
});

test("events attach to jobs", () => {
  const db = setup();
  const job = newJob(db);
  expect(emit(db, "job.created", { a: 1 }, job.id)).toBeOk();
  expect(listEvents(db, job.id)).toBeOk([expect.objectContaining({ type: "job.created" })]);
});

test("corrupt json column is a failure, not a crash", () => {
  const db = setup();
  const job = newJob(db);
  db.$client.run("UPDATE jobs SET release = 'nope' WHERE id = ?", [job.id]);
  expect(getJob(db, job.id)).toBeErr();
});

test("migrations are idempotent on reopen", () => {
  const db = unwrap(openDb(":memory:"));
  const version = parse("test", v.object({ user_version: v.number() }))(db.$client.query("PRAGMA user_version").get());
  expect(version).toBeOk({ user_version: migrations.length });
});

test("drizzle/ is generated from schema.ts (bun run db:generate)", async () => {
  // The same statements, whatever step each landed in.
  const statements = (s: string) =>
    s
      .replaceAll("--> statement-breakpoint", "")
      .split(";")
      .map((x) => x.replaceAll(/\s+/g, " ").trim())
      .filter(Boolean)
      .toSorted();
  const fromSchema = await Bun.$`bunx drizzle-kit export --sql`.cwd(new URL("../..", import.meta.url).pathname).text();
  expect(statements(fromSchema)).toEqual(statements(migrations.join("\n")));
});

test("every generated migration is imported", async () => {
  const journal = await Bun.file(new URL("../../drizzle/meta/_journal.json", import.meta.url)).json();
  expect(migrations).toHaveLength(journal.entries.length);
});
