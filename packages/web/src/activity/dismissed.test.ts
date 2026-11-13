import { expect, test } from "bun:test";
import { type Hidden, hidden, isFailure } from "./dismissed";

test("clearing hides what had settled by then, by id or by time", () => {
  const h: Hidden = { downloads: new Set([7]), runs: new Set(), before: Date.parse("2024-01-02T00:00:00Z") };
  expect(hidden({ id: 7, updatedAt: "2024-01-03T00:00:00Z" }, h.downloads, h)).toBe(true);
  expect(hidden({ id: 1, updatedAt: "2024-01-02T00:00:00Z" }, h.downloads, h)).toBe(true);
  expect(hidden({ id: 1, updatedAt: "2024-01-02T00:00:01Z" }, h.downloads, h)).toBe(false);
});

test("a download removed or swapped away is not a failure", () => {
  expect(isFailure({ state: "failed", reason: "stuck 30 min; no other release" })).toBe(true);
  expect(isFailure({ state: "failed", reason: "removed" })).toBe(false);
  expect(isFailure({ state: "failed", reason: "swapped for Orbital.Decay.2020.720p.WEB-DL.x264-GRP" })).toBe(false);
  expect(isFailure({ state: "failed", reason: "swapped" })).toBe(false);
});
