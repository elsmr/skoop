import { basename, extname } from "node:path";
import { type Db, emit, getItem, type NewEnrichment, settleEnrichment, upsertEnrichment } from "../db";
import { attemptAsync, describe, lift, okAsync, type R, type RA, Result, ResultAsync, traverse } from "../result";
import type { Enricher, MediaItem, Outcome, Target } from "../types";
import type { Enrichment, Job } from "../db/schema";
import type { Applied } from "../plan/import";
import { later } from "../plan/scope";
import { parseRelease, VIDEO_EXT } from "../vocabulary/parse";

const BACKOFF = [1, 6, 24].map((hours) => Temporal.Duration.from({ hours }));
const LAST = Temporal.Duration.from({ hours: 24 });

export const nextAttempt = (attempts: number, now = Temporal.Now.instant()) => now.add(BACKOFF[attempts] ?? LAST);

export const expired = (e: Pick<Enrichment, "createdAt">, deadline: Temporal.Duration, now = Temporal.Now.instant()) =>
  Temporal.Instant.compare(later(e.createdAt, deadline), now) < 0;

const isVideo = (f: string) => VIDEO_EXT.has(extname(f).slice(1).toLowerCase());

// Main videos only; extras under featurettes/ are not worth subtitling.
export const enrichmentsFor = (job: Job, enrichers: string[], applied: Applied[]): NewEnrichment[] =>
  applied
    .filter((a) => isVideo(a.dst) && !/\/featurettes\//.test(a.dst))
    .flatMap((a) =>
      enrichers.map((enricher) => ({
        jobId: job.id,
        enricher,
        path: a.dst,
        originalName: basename(a.src),
        releaseName: job.release.title,
        imdbId: job.imdbId,
        episodeKey: job.episodeKey,
      })),
    );

export const enqueue = (db: Db, news: NewEnrichment[], force = false): R<Enrichment[]> =>
  Result.combine(news.map((n) => upsertEnrichment(db, n, force)));

// The file's own name knows its episode (season packs); the job's key is the
// fallback for files named without one.
export const targetOf = (e: Enrichment, item: MediaItem): Target => {
  const p = parseRelease(e.originalName);
  const key = e.episodeKey?.match(/^S(\d+)(?:E(\d+))?$/);
  const fromKey = { season: key?.[1] ? Number(key[1]) : undefined, episode: key?.[2] ? Number(key[2]) : undefined };
  const fromFile = p.type === "episode" ? { season: p.season, episode: p.episodes[0] } : {};
  return {
    item,
    season: fromFile.season ?? fromKey.season,
    episode: fromFile.episode ?? fromKey.episode,
    path: e.path,
    originalName: e.originalName,
    releaseName: e.releaseName,
  };
};

type Settle = Parameters<typeof settleEnrichment>[2];

const settlement = (e: Enrichment, o: Outcome, deadline: Temporal.Duration): Settle => {
  if (o.status !== "retry") return { state: o.status };
  return expired(e, deadline)
    ? { state: "failed", error: `gave up: ${o.note ?? "nothing found"}` }
    : { state: "pending", nextAt: nextAttempt(e.attempts), error: o.note };
};

// What a caller can watch while rows run: each row as it settles, and the
// running row's progress where the enricher reports one.
export type EnrichHooks = {
  onRow?: (e: Enrichment) => void;
  onProgress?: (e: Enrichment, ratio: number) => void;
};

// One attempt. Provider and I/O failures are retries, not job failures; only
// the deadline turns a retry into `failed`.
export const runEnrichment = (
  db: Db,
  enrichers: Enricher[],
  deadline: Temporal.Duration,
  e: Enrichment,
  hooks: EnrichHooks = {},
): RA<Enrichment> => {
  const record = (o: Outcome, to: Settle) =>
    lift(
      settleEnrichment(db, e.id, to).andThen((row) =>
        emit(
          db,
          `enrich.${e.enricher}.${row.state}`,
          { path: e.path, note: o.note, attempts: row.attempts },
          e.jobId ?? undefined,
        ).map(() => row),
      ),
    ).andTee((row) => hooks.onRow?.(row));
  const enricher = enrichers.find((x) => x.name === e.enricher);
  if (!enricher) return record({ status: "skipped", note: "enricher not configured" }, { state: "skipped" });
  return lift(getItem(db, e.imdbId)).andThen((item) => {
    if (!item) return record({ status: "skipped", note: `item ${e.imdbId} missing` }, { state: "failed" });
    // A media file is untrusted input: an enricher that throws on one is a
    // retry for that row, not the end of the daemon.
    return attemptAsync(
      e.enricher,
      (async () => enricher.apply(targetOf(e, item), (ratio) => hooks.onProgress?.(e, ratio)))(),
    )
      .andThen((r) => r)
      .orElse((f) => okAsync<Outcome>({ status: "retry", note: describe(f) }))
      .andThen((o) => record(o, settlement(e, o, deadline)));
  });
};

// Two lanes, each sequential (providers rate-limit, and it is one library
// disk): what a title needs to play never waits behind what it merely
// benefits from. Rows whose enricher is unknown ride the optional lane.
export const runAll = (
  db: Db,
  enrichers: Enricher[],
  deadline: Temporal.Duration,
  rows: Enrichment[],
  hooks: EnrichHooks = {},
): RA<Enrichment[]> => {
  const essential = new Set(enrichers.filter((x) => x.essential).map((x) => x.name));
  const lane = (own: boolean) =>
    traverse(
      rows.filter((e) => essential.has(e.enricher) === own),
      (e) => runEnrichment(db, enrichers, deadline, e, hooks),
    );
  return ResultAsync.combine([lane(true), lane(false)]).map((lanes) => lanes.flat());
};
