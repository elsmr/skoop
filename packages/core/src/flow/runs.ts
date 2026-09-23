import { basename } from "node:path";
import * as v from "valibot";
import type { Enrichment, EnrichmentRun } from "../db/schema";
import { RUN_KINDS } from "../types";

// One request's standing, read off its rows. `pending` is what will run
// without anyone doing anything (running or due); `waiting` is what sits in
// backoff for a later pass, and is not in the ETA. A schema because the CLI
// reads it back off the daemon's wire.
export const RunView = v.object({
  id: v.number(),
  kind: v.picklist(RUN_KINDS),
  label: v.string(),
  downloadId: v.nullable(v.number()),
  createdAt: v.string(),
  // Newest row change: when a finished run finished.
  updatedAt: v.string(),
  total: v.number(),
  // done or skipped (the file already had it).
  done: v.number(),
  failed: v.number(),
  pending: v.number(),
  waiting: v.number(),
  running: v.array(v.object({ enricher: v.string(), name: v.string(), ratio: v.optional(v.number()) })),
  failures: v.array(v.object({ enricher: v.string(), name: v.string(), error: v.optional(v.string()) })),
  // Absent until there is a settled row of every enricher still to run,
  // here or anywhere in the library.
  etaMs: v.optional(v.number()),
});
export type RunView = v.InferOutput<typeof RunView>;

// Row id → progress ratio for rows an enricher is on right now; the ratio
// is undefined for enrichers that do not report one.
export type InFlight = ReadonlyMap<number, number | undefined>;

const median = (xs: number[]): number | undefined => {
  if (xs.length === 0) return undefined;
  const s = xs.toSorted((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
};

const medians = (rows: Enrichment[]): Map<string, number> => {
  const by = Map.groupBy(
    rows.filter((r) => r.state === "done" && r.durationMs !== null),
    (r) => r.enricher,
  );
  return new Map(
    [...by].flatMap(([enricher, rs]) => {
      const m = median(rs.map((r) => r.durationMs ?? 0));
      return m === undefined ? [] : [[enricher, m]];
    }),
  );
};

const latest = (rows: Enrichment[], first: Enrichment) =>
  rows.reduce((acc, r) => (Temporal.Instant.compare(r.updatedAt, acc) > 0 ? r.updatedAt : acc), first.updatedAt);

// The two lanes run side by side (flow/enrich.ts runAll), so the run takes
// as long as its slower lane. Other runs sharing the lanes are not counted;
// the estimate is for this run alone.
const eta = (
  rows: Enrichment[],
  inFlight: InFlight,
  essential: ReadonlySet<string>,
  med: (enricher: string) => number | undefined,
): number | undefined => {
  const lane = (own: boolean): number | undefined =>
    rows
      .filter((r) => essential.has(r.enricher) === own)
      .reduce<number | undefined>((acc, r) => {
        const m = med(r.enricher);
        if (acc === undefined || m === undefined) return undefined;
        return acc + (inFlight.has(r.id) ? (1 - (inFlight.get(r.id) ?? 0)) * m : m);
      }, 0);
  const [a, b] = [lane(true), lane(false)];
  return a === undefined || b === undefined ? undefined : Math.max(a, b);
};

export const runViews = (
  runs: EnrichmentRun[],
  rows: Enrichment[],
  inFlight: InFlight,
  essential: ReadonlySet<string>,
  now = Temporal.Now.instant(),
): RunView[] => {
  const lib = medians(rows);
  const byRun = Map.groupBy(rows, (r) => r.runId);
  const due = (r: Enrichment) => inFlight.has(r.id) || Temporal.Instant.compare(r.nextAt, now) <= 0;
  return runs.flatMap((run) => {
    const mine = byRun.get(run.id) ?? [];
    const [first] = mine;
    if (!first) return [];
    const own = medians(mine);
    const pending = mine.filter((r) => r.state === "pending");
    const active = pending.filter(due);
    const failed = mine.filter((r) => r.state === "failed");
    return [
      {
        id: run.id,
        kind: run.kind,
        label: run.label,
        downloadId: run.downloadId,
        createdAt: run.createdAt.toString(),
        updatedAt: latest(mine, first).toString(),
        total: mine.length,
        done: mine.filter((r) => r.state === "done" || r.state === "skipped").length,
        failed: failed.length,
        pending: active.length,
        waiting: pending.length - active.length,
        running: active
          .filter((r) => inFlight.has(r.id))
          .map((r) => ({ enricher: r.enricher, name: basename(r.path), ratio: inFlight.get(r.id) })),
        failures: failed.map((r) => ({
          enricher: r.enricher,
          name: basename(r.path),
          error: r.lastError ?? undefined,
        })),
        etaMs: active.length ? eta(active, inFlight, essential, (e) => own.get(e) ?? lib.get(e)) : undefined,
      },
    ];
  });
};
