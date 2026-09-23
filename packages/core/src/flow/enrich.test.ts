import { expect, test } from "bun:test";
import { type Db, dueEnrichments, insertDownload, listEnrichments, listEvents, openDb, upsertItem } from "../db";
import { errAsync, fail, okAsync, ResultAsync } from "../result";
import type { Enricher, Outcome } from "../types";
import type { Enrichment } from "../db/schema";
import { enqueue, enrichmentsFor, expired, nextAttempt, runAll, targetOf } from "./enrich";
import { listRuns } from "../db";
import { lift } from "../result";
import { unwrap } from "../test";

const runDue = (db: Db, enrichers: Enricher[], deadlineDays: number) =>
  lift(dueEnrichments(db)).andThen((rows) =>
    runAll(db, enrichers, Temporal.Duration.from({ days: deadlineDays }), rows),
  );

const setup = () => {
  const db = unwrap(openDb(":memory:"));
  expect(
    upsertItem(db, {
      imdbId: "tt0000002",
      kind: "series",
      title: "Quiet Signal",
      year: 2020,
      ids: {},
    }),
  ).toBeOk();
  const download = unwrap(
    insertDownload(db, {
      imdbId: "tt0000002",
      episodeKey: "S01",
      release: { indexer: "x", title: "Quiet.Signal.S01.1080p.WEB-GRP" },
      client: "transmission",
      clientId: "1",
    }),
  );
  return { db, download };
};

const manual = { kind: "manual" as const, label: "test", downloadId: null };
const queue = (db: Db, rows: Parameters<typeof enqueue>[2], force = false) =>
  unwrap(enqueue(db, manual, rows, force)).rows;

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
  {
    src: "/dl/pack/Extras/gag.mkv",
    dst: "/lib/Shows/Q/featurettes/gag.mkv",
    strategy: "hardlink" as const,
  },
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
  const { download } = setup();
  const rows = enrichmentsFor(download, ["subtitles"], applied);
  expect(rows).toEqual([
    expect.objectContaining({
      path: "/lib/Shows/Q/S01/Quiet Signal S01E01.mkv",
      originalName: "Quiet.Signal.S01E01.1080p.WEB-GRP.mkv",
      releaseName: "Quiet.Signal.S01.1080p.WEB-GRP",
      episodeKey: "S01",
    }),
  ]);
});

test("targetOf: episode from the file name, season from the download key as fallback", () => {
  const base: Enrichment = {
    id: 1,
    downloadId: 1,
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
    durationMs: null,
    runId: 1,
    createdAt: Temporal.Instant.fromEpochMilliseconds(0),
    updatedAt: Temporal.Instant.fromEpochMilliseconds(0),
  };
  const item = {
    imdbId: "tt0000002" as const,
    kind: "series" as const,
    title: "Q",
    ids: {},
  };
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

test("enqueue is idempotent; a pending row moves to the run asking now; a settled one stays put unless forced", async () => {
  const { db, download } = setup();
  const rows = enrichmentsFor(download, ["subtitles"], applied);
  const first = unwrap(enqueue(db, { kind: "import", label: "Quiet Signal S01", downloadId: download.id }, rows));
  const again = unwrap(enqueue(db, manual, rows));
  expect(again.rows.map((r) => r.id)).toEqual(first.rows.map((r) => r.id));
  expect(again.rows[0]?.runId).toBe(again.run?.id);
  expect(dueEnrichments(db)).toBeOk([expect.objectContaining({ id: first.rows[0]?.id, state: "pending" })]);

  await runDue(db, [fake({ status: "done" })], 14);
  const settled = unwrap(enqueue(db, manual, rows));
  expect(settled.run).toBeUndefined();
  expect(settled.rows[0]).toMatchObject({ state: "done", runId: again.run?.id, durationMs: expect.any(Number) });
  const forced = unwrap(enqueue(db, manual, rows, true));
  expect(forced.rows[0]).toMatchObject({ state: "pending", runId: forced.run?.id, attempts: 0 });
  expect(unwrap(listRuns(db)).map((r) => r.id)).toEqual([forced, again, first].map((q) => q.run?.id ?? -1));
});

test("run: done and skipped settle; retry schedules; failure or a throw is a retry; events recorded", async () => {
  const { db, download } = setup();
  queue(db, enrichmentsFor(download, ["subtitles"], applied));

  expect(await runDue(db, [fake("fail")], 14)).toBeOk([
    expect.objectContaining({
      state: "pending",
      attempts: 1,
      lastError: "p: boom",
    }),
  ]);
  expect(dueEnrichments(db)).toBeOk([]);

  queue(db, enrichmentsFor(download, ["subtitles"], applied), true);
  expect(await runDue(db, [fake("throw")], 14)).toBeOk([
    expect.objectContaining({
      state: "pending",
      attempts: 1,
      lastError: expect.stringContaining("call stack"),
    }),
  ]);

  queue(db, enrichmentsFor(download, ["subtitles"], applied), true);
  expect(await runDue(db, [fake({ status: "retry", note: "en:none" })], 14)).toBeOk([
    expect.objectContaining({
      state: "pending",
      attempts: 1,
      lastError: "en:none",
    }),
  ]);

  queue(db, enrichmentsFor(download, ["subtitles"], applied), true);
  expect(await runDue(db, [fake({ status: "done", note: "en:p" })], 14)).toBeOk([
    expect.objectContaining({ state: "done", lastError: null }),
  ]);
  expect(await runDue(db, [fake({ status: "done" })], 14)).toBeOk([]);

  expect(listEvents(db, download.id)).toBeOk([
    expect.objectContaining({ type: "enrich.subtitles.pending" }),
    expect.objectContaining({ type: "enrich.subtitles.pending" }),
    expect.objectContaining({ type: "enrich.subtitles.pending" }),
    expect.objectContaining({ type: "enrich.subtitles.done" }),
  ]);
  expect(listEnrichments(db, { downloadId: download.id })).toBeOk([expect.objectContaining({ state: "done" })]);
  expect(listEnrichments(db, { pathPrefix: "/lib/Shows/Q/" })).toBeOk([expect.objectContaining({ state: "done" })]);
  expect(listEnrichments(db, { pathPrefix: "/lib/Movies/" })).toBeOk([]);
});

test("run: the attempt is claimed before it runs, so a run that never returns is already backed off", async () => {
  const { db, download } = setup();
  queue(db, enrichmentsFor(download, ["subtitles"], applied));
  const hung: Enricher = {
    ...fake("fail"),
    apply: () => new ResultAsync(new Promise(() => {})),
  };
  void runDue(db, [hung], 14);
  await Bun.sleep(0);
  expect(dueEnrichments(db)).toBeOk([]);
  expect(listEnrichments(db, { downloadId: download.id })).toBeOk([
    expect.objectContaining({
      state: "pending",
      attempts: 1,
      lastError: "attempt 1 did not finish",
    }),
  ]);
});

test("run: past the deadline a retry becomes failed; unknown enricher is skipped", async () => {
  const { db, download } = setup();
  const [row] = queue(db, enrichmentsFor(download, ["subtitles", "transcode"], applied));
  db.$client.run("UPDATE enrichments SET created_at = unixepoch('2020-01-01') WHERE id = ?", [row?.id ?? 0]);
  expect(await runDue(db, [fake({ status: "retry" })], 14)).toBeOk([
    expect.objectContaining({
      enricher: "subtitles",
      state: "failed",
      lastError: "gave up: nothing found",
    }),
    expect.objectContaining({ enricher: "transcode", state: "skipped" }),
  ]);
});
