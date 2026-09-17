import { expect, test } from "bun:test";
import { type Db, dueEnrichments, insertJob, listEnrichments, listEvents, openDb, upsertItem } from "../db";
import { errAsync, fail, okAsync, ResultAsync } from "../result";
import type { Enricher, Outcome } from "../types";
import type { Enrichment } from "../db/schema";
import { enqueue, enrichmentsFor, expired, nextAttempt, runAll, targetOf } from "./enrich";
import { lift } from "../result";
import { unwrap } from "../test";

const runDue = (db: Db, enrichers: Enricher[], deadlineDays: number) =>
  lift(dueEnrichments(db)).andThen((rows) =>
    runAll(db, enrichers, Temporal.Duration.from({ days: deadlineDays }), rows),
  );

const setup = () => {
  const db = unwrap(openDb(":memory:"));
  expect(upsertItem(db, { imdbId: "tt0000002", kind: "show", title: "Quiet Signal", year: 2020, ids: {} })).toBeOk();
  const job = unwrap(
    insertJob(db, {
      imdbId: "tt0000002",
      episodeKey: "S01",
      release: { indexer: "x", title: "Quiet.Signal.S01.1080p.WEB-GRP" },
      client: "transmission",
      clientId: "1",
    }),
  );
  return { db, job };
};

const applied = [
  {
    src: "/dl/pack/Quiet.Signal.S01E01.1080p.WEB-GRP.mkv",
    dst: "/lib/Shows/Q/S01/Quiet Signal S01E01.mkv",
    strategy: "hardlink" as const,
  },
  {
    src: "/dl/pack/Quiet.Signal.S01E01.1080p.WEB-GRP.en.srt",
    dst: "/lib/Shows/Q/S01/Quiet Signal S01E01.en.srt",
    strategy: "hardlink" as const,
  },
  { src: "/dl/pack/Extras/gag.mkv", dst: "/lib/Shows/Q/featurettes/gag.mkv", strategy: "hardlink" as const },
];

const fake = (outcome: Outcome | "fail" | "throw"): Enricher => ({
  name: "subtitles",
  essential: false,
  apply: () =>
    outcome === "throw"
      ? new ResultAsync(Promise.reject(new RangeError("Maximum call stack size exceeded")))
      : outcome === "fail"
        ? errAsync(fail("p", "boom"))
        : okAsync(outcome),
  test: () => Promise.resolve({ name: "subtitles", ok: true }),
});

test("enrichmentsFor: main videos only, one row per enricher, original name kept", () => {
  const { job } = setup();
  const rows = enrichmentsFor(job, ["subtitles"], applied);
  expect(rows).toEqual([
    expect.objectContaining({
      path: "/lib/Shows/Q/S01/Quiet Signal S01E01.mkv",
      originalName: "Quiet.Signal.S01E01.1080p.WEB-GRP.mkv",
      releaseName: "Quiet.Signal.S01.1080p.WEB-GRP",
      episodeKey: "S01",
    }),
  ]);
});

test("targetOf: episode from the file name, season from the job key as fallback", () => {
  const base: Enrichment = {
    id: 1,
    jobId: 1,
    enricher: "subtitles",
    path: "/x.mkv",
    originalName: "Quiet.Signal.S01E03.mkv",
    releaseName: "r",
    imdbId: "tt0000002",
    episodeKey: "S01",
    state: "pending",
    attempts: 0,
    nextAt: Temporal.Instant.fromEpochMilliseconds(0),
    lastError: null,
    createdAt: Temporal.Instant.fromEpochMilliseconds(0),
    updatedAt: Temporal.Instant.fromEpochMilliseconds(0),
  };
  const item = { imdbId: "tt0000002" as const, kind: "show" as const, title: "Q", ids: {} };
  expect(targetOf(base, item)).toMatchObject({ season: 1, episode: 3 });
  expect(targetOf({ ...base, originalName: "03.mkv", episodeKey: "S02E05" }, item)).toMatchObject({
    season: 2,
    episode: 5,
  });
});

test("backoff grows then settles daily; deadline is measured from creation", () => {
  const now = Temporal.Instant.from("2026-01-01T00:00:00Z");
  const hours = (i: Temporal.Instant) => i.since(now).total("hours");
  const deadline = Temporal.Duration.from({ days: 14 });
  expect([0, 1, 2, 3, 9].map((n) => hours(nextAttempt(n, now)))).toEqual([1, 6, 24, 24, 24]);
  expect(expired({ createdAt: Temporal.Instant.from("2025-12-20T00:00:00Z") }, deadline, now)).toBe(false);
  expect(expired({ createdAt: Temporal.Instant.from("2025-12-01T00:00:00Z") }, deadline, now)).toBe(true);
});

test("enqueue is idempotent; force re-queues", () => {
  const { db, job } = setup();
  const rows = enrichmentsFor(job, ["subtitles"], applied);
  const first = unwrap(enqueue(db, rows));
  expect(unwrap(enqueue(db, rows)).map((r) => r.id)).toEqual(first.map((r) => r.id));
  expect(dueEnrichments(db)).toBeOk([expect.objectContaining({ id: first[0]?.id, state: "pending" })]);
});

test("run: done and skipped settle; retry schedules; failure or a throw is a retry; events recorded", async () => {
  const { db, job } = setup();
  unwrap(enqueue(db, enrichmentsFor(job, ["subtitles"], applied)));

  expect(await runDue(db, [fake("fail")], 14)).toBeOk([
    expect.objectContaining({ state: "pending", attempts: 1, lastError: "p: boom" }),
  ]);
  expect(dueEnrichments(db)).toBeOk([]);

  unwrap(enqueue(db, enrichmentsFor(job, ["subtitles"], applied), true));
  expect(await runDue(db, [fake("throw")], 14)).toBeOk([
    expect.objectContaining({ state: "pending", attempts: 1, lastError: expect.stringContaining("call stack") }),
  ]);

  unwrap(enqueue(db, enrichmentsFor(job, ["subtitles"], applied), true));
  expect(await runDue(db, [fake({ status: "retry", note: "en:none" })], 14)).toBeOk([
    expect.objectContaining({ state: "pending", attempts: 1, lastError: "en:none" }),
  ]);

  unwrap(enqueue(db, enrichmentsFor(job, ["subtitles"], applied), true));
  expect(await runDue(db, [fake({ status: "done", note: "en:p" })], 14)).toBeOk([
    expect.objectContaining({ state: "done", lastError: null }),
  ]);
  expect(await runDue(db, [fake({ status: "done" })], 14)).toBeOk([]);

  expect(listEvents(db, job.id)).toBeOk([
    expect.objectContaining({ type: "enrich.subtitles.pending" }),
    expect.objectContaining({ type: "enrich.subtitles.pending" }),
    expect.objectContaining({ type: "enrich.subtitles.pending" }),
    expect.objectContaining({ type: "enrich.subtitles.done" }),
  ]);
  expect(listEnrichments(db, { jobId: job.id })).toBeOk([expect.objectContaining({ state: "done" })]);
  expect(listEnrichments(db, { pathPrefix: "/lib/Shows/Q/" })).toBeOk([expect.objectContaining({ state: "done" })]);
  expect(listEnrichments(db, { pathPrefix: "/lib/Movies/" })).toBeOk([]);
});

test("run: past the deadline a retry becomes failed; unknown enricher is skipped", async () => {
  const { db, job } = setup();
  const [row] = unwrap(enqueue(db, enrichmentsFor(job, ["subtitles", "transcode"], applied)));
  db.$client.run("UPDATE enrichments SET created_at = unixepoch('2020-01-01') WHERE id = ?", [row?.id ?? 0]);
  expect(await runDue(db, [fake({ status: "retry" })], 14)).toBeOk([
    expect.objectContaining({ enricher: "subtitles", state: "failed", lastError: "gave up: nothing found" }),
    expect.objectContaining({ enricher: "transcode", state: "skipped" }),
  ]);
});
