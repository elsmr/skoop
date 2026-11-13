import { expect, test } from "bun:test";
import type { Enrichment } from "@skoop/contract";
import { eventText, subsSummary } from "./status";
import { ago } from "./style";

test("relative time rounds down and falls back to a date", () => {
  const now = Temporal.Instant.from("2026-09-14T21:00:00Z");
  const at = (secs: number) => now.subtract({ seconds: secs });
  expect(ago(at(5), now)).toBe("just now");
  expect(ago(at(90), now)).toBe("1m ago");
  expect(ago(at(3 * 3600 + 59 * 60), now)).toBe("3h ago");
  expect(ago(at(6 * 86400), now)).toBe("6d ago");
  expect(ago("2026-09-01T12:00:00Z", now)).toBe("Sep 1");
  expect(ago("2025-12-31T12:00:00Z", now)).toBe("Dec 31 2025");
});

test("subs summarises the subtitles enricher only; timing rows alone claim nothing", () => {
  const row = (enricher: string, state: Enrichment["state"]): Enrichment => ({
    id: 1,
    downloadId: 13,
    runId: 1,
    enricher,
    path: "/m/x.mkv",
    originalName: "x.mkv",
    releaseName: "x",
    imdbId: "tt0000032",
    episodeKey: "S01E01",
    state,
    attempts: 0,
    nextAt: "2026-11-13T00:00:00Z",
    lastError: null,
    durationMs: null,
    createdAt: "2026-11-13T00:00:00Z",
    updatedAt: "2026-11-13T00:00:00Z",
  });
  expect(subsSummary([row("subtitle_timing", "skipped"), row("keyframes", "done")])).toBe("");
  expect(subsSummary([row("subtitles", "done"), row("subtitle_timing", "pending")])).toContain("subs");
  expect(subsSummary([row("subtitles", "pending"), row("subtitles", "done")])).toContain("1/2");
});

test("a stuck or swapped download's events read as words, others as their payload", () => {
  const at = { id: 1, ts: "2026-09-14T21:00:00Z", downloadId: 5 };
  expect(eventText({ ...at, type: "download.stuck", payload: { minutes: 30 } })).toBe("no new data for 30 min");
  expect(eventText({ ...at, type: "download.swapped", payload: { to: 6, reason: "stuck 30 min" } })).toBe(
    "swapped for download 6: stuck 30 min",
  );
  expect(eventText({ ...at, type: "download.requested", payload: { via: "web" } })).toBe('{"via":"web"}');
});
