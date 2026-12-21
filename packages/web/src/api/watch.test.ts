import { expect, spyOn, test } from "bun:test";
import type { WatchView } from "@skoop/contract";
import { okAsync } from "@skoop/std/result";
import { markUndoable, undoWatch } from "./watch";

const row = (key: string, r: Partial<WatchView> = {}): WatchView => ({
  imdbId: "tt1",
  key,
  position: 0,
  duration: null,
  watched: true,
  updatedAt: "2025-01-01T00:00:00Z",
  ...r,
});

test("undoing a mark puts back changed rows and clears the new ones", () => {
  const before = [row("S01E01"), row("S01E02", { watched: false, position: 600, duration: 2400 })];
  const now = [row("S01E01"), row("S01E02"), row("S01E03")];
  expect(undoWatch(before, now)).toEqual([
    ["S01E02", { position: 600, duration: 2400 }],
    ["S01E03", { watched: false }],
  ]);
});

test("undoing an unmark brings every row back", () => {
  const before = [row("movie", { watched: false, position: 900 })];
  expect(undoWatch(before, [])).toEqual([["movie", { position: 900 }]]);
});

test("undoing a hide touches the newest row so the title is back on Continue watching", () => {
  const before = [row("S01E01"), row("S01E02", { watched: false, position: 60, updatedAt: "2025-02-01T00:00:00Z" })];
  expect(undoWatch(before, before, { hidden: true })).toEqual([["S01E02", { position: 60 }]]);
});

test("undoing a mark made before the watch store loaded leaves the rows it found alone", async () => {
  const daemon = { rows: [row("S01E01"), row("S01E02", { watched: false, position: 600, duration: 2400 })] };
  const reports: [string, unknown][] = [];
  const daemonFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT" && typeof input === "string" && typeof init.body === "string")
      reports.push([input, JSON.parse(init.body)]);
    return Response.json({ rows: daemon.rows, next: {}, hidden: {}, resume: [] });
  };
  const fetched = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(daemonFetch, { preconnect: fetch.preconnect }),
  );
  const mark = () => {
    daemon.rows = [row("S01E01"), row("S01E02"), row("S01E03")];
    return okAsync(undefined);
  };
  const undo = await markUndoable("tt1", mark).andThen((u) => u());
  fetched.mockRestore();
  expect(undo.isOk()).toBe(true);
  expect(reports).toEqual([
    ["/api/watch/tt1/S01E02", { position: 600, duration: 2400 }],
    ["/api/watch/tt1/S01E03", { watched: false }],
  ]);
});
