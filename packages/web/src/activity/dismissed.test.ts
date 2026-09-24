import { expect, test } from "bun:test";
import { type Hidden, hidden } from "./dismissed";

test("clearing hides what had settled by then, by id or by time", () => {
  const h: Hidden = { downloads: new Set([7]), runs: new Set(), before: Date.parse("2024-01-02T00:00:00Z") };
  expect(hidden({ id: 7, updatedAt: "2024-01-03T00:00:00Z" }, h.downloads, h)).toBe(true);
  expect(hidden({ id: 1, updatedAt: "2024-01-02T00:00:00Z" }, h.downloads, h)).toBe(true);
  expect(hidden({ id: 1, updatedAt: "2024-01-02T00:00:01Z" }, h.downloads, h)).toBe(false);
});
