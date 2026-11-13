import type { DownloadRow } from "@skoop/contract";
import { attempt, parseJson } from "@skoop/std/result";
import { create } from "zustand";

const DAY = 86_400_000;
// Timestamps arrive as ISO 8601 (Response.json of a Date).
const utc = (ts: string) => Date.parse(ts);

// A failure shows on the card for a day, then only in the title's history.
// Removing a download yourself, or swapping it for another release, is
// recorded as failed too; that is not news.
export const isFailure = (j: Pick<DownloadRow, "state" | "reason">) =>
  j.state === "failed" && j.reason !== "removed" && !j.reason?.startsWith("swapped");
export const isRecentFailure = (j: DownloadRow, h: Hidden, now = Date.now()) =>
  isFailure(j) && now - utc(j.updatedAt) < DAY && !hidden(j, h.downloads, h);

// Failures the user has not opened Activity since. Acknowledgement is the
// highest failed download id seen, kept in localStorage; the rows stay in Recent.
const SEEN = "skoop.failuresSeen";
export const seenFailures = () => Number(localStorage.getItem(SEEN) ?? 0);
export const newestFailure = (downloads: DownloadRow[]) => Math.max(0, ...downloads.filter(isFailure).map((j) => j.id));
export const markFailuresSeen = (downloads: DownloadRow[]) => {
  const top = newestFailure(downloads);
  if (top > seenFailures()) localStorage.setItem(SEEN, String(top));
};
export const unseenFailures = (downloads: DownloadRow[], seen: number, h: Hidden) =>
  downloads.filter((j) => isFailure(j) && j.id > seen && !hidden(j, h.downloads, h));

// What the user has cleared from Activity: rows one at a time by id, or
// everything settled up to a moment. A local choice about what to look at,
// not a deletion: the title's own history and the CLI still list them.
export type Hidden = { downloads: ReadonlySet<number>; runs: ReadonlySet<number>; before: number };
export const hidden = (x: { id: number; updatedAt: string }, ids: ReadonlySet<number>, h: Hidden) =>
  ids.has(x.id) || utc(x.updatedAt) <= h.before;
export const NONE_HIDDEN: Hidden = { downloads: new Set(), runs: new Set(), before: 0 };

const KEYS = { downloads: "skoop.dismissed", runs: "skoop.dismissedRuns", before: "skoop.clearedAt" };
const readIds = (key: string): ReadonlySet<number> =>
  new Set(
    attempt("activity", () => localStorage.getItem(key) ?? "[]")
      .andThen((text) => parseJson(text))
      .map((raw) => (Array.isArray(raw) ? raw.filter((x): x is number => typeof x === "number") : []))
      .unwrapOr([]),
  );
const read = (): Hidden => ({
  downloads: readIds(KEYS.downloads),
  runs: readIds(KEYS.runs),
  before: attempt("activity", () => Number(localStorage.getItem(KEYS.before)) || 0).unwrapOr(0),
});
export const useHidden = create<Hidden>(read);
const set = (next: Hidden) => {
  localStorage.setItem(KEYS.downloads, JSON.stringify([...next.downloads]));
  localStorage.setItem(KEYS.runs, JSON.stringify([...next.runs]));
  localStorage.setItem(KEYS.before, String(next.before));
  useHidden.setState(next, true);
};
export const dismiss = (ids: number[]) => {
  const h = useHidden.getState();
  set({ ...h, downloads: new Set([...h.downloads, ...ids]) });
};
export const dismissRuns = (ids: number[]) => {
  const h = useHidden.getState();
  set({ ...h, runs: new Set([...h.runs, ...ids]) });
};
// The line is the newest row shown, in server time, so clock skew cannot
// leave a row behind. Ids below the line are redundant once it moves.
export const clearActivity = (upTo: string) => set({ downloads: new Set(), runs: new Set(), before: utc(upTo) });
