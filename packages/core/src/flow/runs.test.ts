import { expect, test } from "bun:test";
import type { Enrichment, EnrichmentRun } from "@skoop/contract";
import { runViews } from "./runs";

const now = Temporal.Instant.from("2026-01-01T12:00:00Z");
const t = (s: string) => Temporal.Instant.from(s);

const run = (id: number, kind: EnrichmentRun["kind"] = "manual"): EnrichmentRun => ({
  id,
  kind,
  label: `run ${id}`,
  downloadId: null,
  createdAt: t("2026-01-01T10:00:00Z"),
});

const row = (id: number, runId: number, enricher: string, p: Partial<Enrichment> = {}): Enrichment => ({
  id,
  downloadId: null,
  runId,
  enricher,
  path: `/lib/Movies/M/${id}.mkv`,
  originalName: `${id}.mkv`,
  releaseName: `${id}`,
  imdbId: "tt0000001",
  episodeKey: null,
  state: "pending",
  attempts: 0,
  nextAt: t("2026-01-01T11:00:00Z"),
  lastError: null,
  durationMs: null,
  createdAt: t("2026-01-01T10:00:00Z"),
  updatedAt: t("2026-01-01T10:00:00Z"),
  ...p,
});

const essential = new Set(["keyframes"]);

test("counts: done includes skipped; due and backoff pending are told apart; empty runs vanish", () => {
  const rows = [
    row(1, 1, "keyframes", { state: "done", durationMs: 1000, updatedAt: t("2026-01-01T11:30:00Z") }),
    row(2, 1, "keyframes", { state: "skipped" }),
    row(3, 1, "keyframes", { state: "failed", lastError: "no video stream" }),
    row(4, 1, "keyframes"),
    row(5, 1, "subtitles", { nextAt: t("2026-01-01T18:00:00Z"), attempts: 1 }),
  ];
  const [v] = runViews([run(1), run(2)], rows, new Map(), essential, now);
  expect(runViews([run(1), run(2)], rows, new Map(), essential, now)).toHaveLength(1);
  expect(v).toMatchObject({
    id: 1,
    total: 5,
    done: 2,
    failed: 1,
    pending: 1,
    waiting: 1,
    running: [],
    failures: [{ enricher: "keyframes", name: "3.mkv", error: "no video stream" }],
    updatedAt: "2026-01-01T11:30:00Z",
  });
});

test("a claimed row is running even though its nextAt was pushed out", () => {
  const rows = [row(1, 1, "subtitles", { nextAt: t("2026-01-01T13:00:00Z"), attempts: 1 })];
  const [v] = runViews([run(1)], rows, new Map([[1, undefined]]), essential, now);
  expect(v).toMatchObject({ pending: 1, waiting: 0, running: [{ enricher: "subtitles", name: "1.mkv" }] });
});

test("eta: this run's medians first, the library's as fallback, none without either", () => {
  const rows = [
    // Another run's history: keyframes take 10s, subtitles 2s.
    row(1, 9, "keyframes", { state: "done", durationMs: 10_000 }),
    row(2, 9, "subtitles", { state: "done", durationMs: 2_000 }),
    // This run: two keyframes done fast, one running at 50%, two queued; three subtitles queued.
    row(3, 1, "keyframes", { state: "done", durationMs: 4_000 }),
    row(4, 1, "keyframes", { state: "done", durationMs: 6_000 }),
    row(5, 1, "keyframes"),
    row(6, 1, "keyframes"),
    row(7, 1, "keyframes"),
    row(8, 1, "subtitles"),
    row(9, 1, "subtitles"),
    row(10, 1, "subtitles"),
  ];
  const inFlight = new Map<number, number | undefined>([[5, 0.5]]);
  const [v] = runViews([run(1)], rows, inFlight, essential, now);
  // keyframes lane: own median 5s → 0.5×5 + 5 + 5 = 12.5s; subtitles lane: library 2s × 3 = 6s.
  expect(v?.etaMs).toBe(12_500);
  expect(v?.running).toEqual([{ enricher: "keyframes", name: "5.mkv", ratio: 0.5 }]);

  const [none] = runViews([run(1)], [row(1, 1, "trickplay")], new Map(), essential, now);
  expect(none?.etaMs).toBeUndefined();

  const [settled] = runViews(
    [run(1)],
    [row(1, 1, "keyframes", { state: "done", durationMs: 1 })],
    new Map(),
    essential,
    now,
  );
  expect(settled?.etaMs).toBeUndefined();
});
