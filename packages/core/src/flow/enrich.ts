import { basename, extname, relative, sep } from "node:path";
import {
  claimEnrichment,
  type Db,
  deleteEmptyRun,
  emit,
  getItem,
  insertRun,
  type NewEnrichment,
  type NewRun,
  settleEnrichment,
  upsertEnrichment,
} from "../db";
import { listUsers } from "../db/auth";
import type { User } from "../db/schema";
import { log } from "../log";
import { inSpan, instruments } from "../telemetry";
import type {
  Enricher,
  ImdbId,
  MediaItem,
  MetadataService,
  EnrichOutcome,
  Target,
  Enrichment,
  EnrichmentRun,
  Download,
  Skipped,
} from "@skoop/contract";
import type { Applied } from "../plan/import";
import { imdbTag, walk } from "../plan/library";
import { later } from "../plan/scope";
import { parseRelease, isVideo } from "../vocabulary/parse";
import {
  attemptAsync,
  describe,
  lift,
  ok,
  okAsync,
  type R,
  type RA,
  Result,
  ResultAsync,
  traverse,
} from "@skoop/std/result";

const BACKOFF = [1, 6, 24].map((hours) => Temporal.Duration.from({ hours }));
const LAST = Temporal.Duration.from({ hours: 24 });

export const nextAttempt = (attempts: number, now = Temporal.Now.instant()) => now.add(BACKOFF[attempts] ?? LAST);

export const expired = (e: Pick<Enrichment, "createdAt">, deadline: Temporal.Duration, now = Temporal.Now.instant()) =>
  Temporal.Instant.compare(later(Temporal.Instant.from(e.createdAt), deadline), now) < 0;

// Main videos only; extras under featurettes/ are not worth subtitling.
export const enrichmentsFor = (download: Download, enrichers: string[], applied: Applied[]): NewEnrichment[] =>
  applied
    .filter((a) => isVideo(a.dst) && !/\/featurettes\//.test(a.dst))
    .flatMap((a) =>
      enrichers.map((enricher) => ({
        downloadId: download.id,
        enricher,
        path: a.dst,
        originalName: basename(a.src),
        releaseName: download.release.title,
        imdbId: download.imdbId,
        episodeKey: download.episodeKey,
      })),
    );

// A row already settled by someone else stays theirs; see upsertEnrichment.
const wanted = (e: Enrichment): NewEnrichment => ({
  downloadId: e.downloadId,
  enricher: e.enricher,
  path: e.path,
  originalName: e.originalName,
  releaseName: e.releaseName,
  imdbId: e.imdbId,
  episodeKey: e.episodeKey,
});

export const runLabel = (download: Pick<Download, "imdbId" | "episodeKey">, item?: MediaItem) =>
  `${item?.title ?? download.imdbId}${download.episodeKey ? ` ${download.episodeKey}` : ""}`;

export type Queued = { run?: EnrichmentRun; rows: Enrichment[] };

// Rows land under a fresh run; when none did (all already settled and not
// forced) the run goes again, so nothing shows an empty request.
export const enqueue = (db: Db, run: NewRun, news: (NewEnrichment | Enrichment)[], force = false): R<Queued> =>
  insertRun(db, run).andThen((r) =>
    Result.combine(news.map((n) => upsertEnrichment(db, "id" in n ? wanted(n) : n, r.id, force))).andThen((rows) =>
      rows.some((x) => x.runId === r.id) ? ok({ run: r, rows }) : deleteEmptyRun(db, r.id).map(() => ({ rows })),
    ),
  );

// The `[imdbid-tt…]` tag sits on the title folder; anything under it inherits.
const tagIn = (path: string): ImdbId | undefined =>
  path
    .split(sep)
    .map(imdbTag)
    .find((t): t is ImdbId => t !== undefined);

// Library files have no torrent behind them: the file is its own release
// name, so matching leans on the hash and the IMDb id. Files without a tag
// above them, or whose title metadata does not know, are reported, not rows.
export const backfillRows = (
  meta: Pick<MetadataService, "get">,
  dir: string,
  enrichers: string[],
): RA<{ rows: NewEnrichment[]; skipped: Skipped[] }> =>
  walk(dir)
    .map((files) => files.filter(isVideo).filter((f) => !f.split(sep).includes("featurettes")))
    .andThen((videos) =>
      traverse(videos, (path): RA<{ rows: NewEnrichment[]; skipped: Skipped[] }> => {
        const imdbId = tagIn(path);
        const skip = (reason: string) => ({ rows: [], skipped: [{ path: relative(dir, path), reason }] });
        if (!imdbId) return okAsync(skip("no [imdbid-…] tag above it; run organize first"));
        return meta.get(imdbId).map((item) =>
          item
            ? {
                rows: enrichers.map((enricher) => ({
                  downloadId: null,
                  enricher,
                  path,
                  originalName: basename(path),
                  releaseName: basename(path, extname(path)),
                  imdbId,
                  episodeKey: null,
                })),
                skipped: [],
              }
            : skip(`${imdbId} unknown to metadata`),
        );
      }),
    )
    .map((parts) => ({ rows: parts.flatMap((p) => p.rows), skipped: parts.flatMap((p) => p.skipped) }));

// The file's own name knows its episode (season packs); the download's key is the
// fallback for files named without one.
export const targetOf = (
  e: Pick<Enrichment, "episodeKey" | "path" | "originalName" | "releaseName">,
  item: MediaItem,
): Target => {
  const p = parseRelease(e.originalName);
  const key = e.episodeKey?.match(/^S(\d+)(?:E(\d+))?$/);
  const fromKey = {
    season: key?.[1] ? Number(key[1]) : undefined,
    episode: key?.[2] ? Number(key[2]) : undefined,
  };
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

type Settle = Omit<Parameters<typeof settleEnrichment>[2], "durationMs">;

const settlement = (e: Enrichment, o: EnrichOutcome, deadline: Temporal.Duration): Settle => {
  if (o.status !== "retry") return { state: o.status };
  return expired(e, deadline)
    ? { state: "failed", error: `gave up: ${o.note ?? "nothing found"}` }
    : { state: "pending", error: o.note };
};

// What a caller can watch while rows run: each row as its attempt starts
// and as it settles, and the running row's progress where the enricher
// reports one.
export type EnrichHooks = {
  onStart?: (e: Enrichment) => void;
  onRow?: (e: Enrichment) => void;
  onProgress?: (e: Enrichment, ratio: number) => void;
};

// One attempt, claimed in the db before it runs. Provider and I/O failures
// are retries, not download failures; only the deadline turns a retry into `failed`.
export const runEnrichment = (
  db: Db,
  enrichers: Enricher[],
  deadline: Temporal.Duration,
  e: Enrichment,
  hooks: EnrichHooks = {},
): RA<Enrichment> =>
  inSpan(
    `enrich ${e.enricher}`,
    {
      attributes: {
        "skoop.enricher": e.enricher,
        "skoop.imdb": e.imdbId,
        "skoop.download": e.downloadId ?? undefined,
        "skoop.run": e.runId ?? undefined,
      },
    },
    (span) =>
      lift(claimEnrichment(db, e.id, nextAttempt(e.attempts)))
        .andTee((claimed) => hooks.onStart?.(claimed))
        .andThen((claimed) => attemptClaimed(db, enrichers, deadline, claimed, hooks))
        .andTee((row) => span.setAttribute("skoop.enrich.state", row.state)),
  );

// What the users' preferences add to every enricher's own configuration.
export const askedBy = (users: Pick<User, "prefs">[]) => ({
  languages: [...new Set(users.flatMap((u) => u.prefs.languages ?? []))],
  sdh: users.flatMap((u) => (u.prefs.sdh === undefined ? [] : [u.prefs.sdh])),
});

const attemptClaimed = (
  db: Db,
  enrichers: Enricher[],
  deadline: Temporal.Duration,
  e: Enrichment,
  hooks: EnrichHooks,
): RA<Enrichment> => {
  const started = performance.now();
  const record = (o: EnrichOutcome, to: Settle) => {
    const took = (performance.now() - started) / 1000;
    instruments.enrich().record(took, { "skoop.enricher": e.enricher, "skoop.enrich.state": to.state });
    log.debug("enrich.settled", {
      enricher: e.enricher,
      file: basename(e.path),
      state: to.state,
      note: o.note,
      s: took,
    });
    return lift(
      settleEnrichment(db, e.id, { ...to, durationMs: Math.round(performance.now() - started) }).andThen((row) =>
        emit(
          db,
          `enrich.${e.enricher}.${row.state}`,
          { path: e.path, note: o.note, attempts: row.attempts },
          e.downloadId ?? undefined,
        ).map(() => row),
      ),
    ).andTee((row) => hooks.onRow?.(row));
  };
  const enricher = enrichers.find((x) => x.name === e.enricher);
  if (!enricher) return record({ status: "skipped", note: "enricher not configured" }, { state: "skipped" });
  return lift(Result.combine([getItem(db, e.imdbId), listUsers(db)])).andThen(([item, users]) => {
    if (!item) return record({ status: "skipped", note: `item ${e.imdbId} missing` }, { state: "failed" });
    const { languages, sdh } = askedBy(users);
    // A media file is untrusted input: an enricher that throws on one is a
    // retry for that row, not the end of the daemon.
    return attemptAsync(
      e.enricher,
      (async () => enricher.apply({ ...targetOf(e, item), languages, sdh }, (ratio) => hooks.onProgress?.(e, ratio)))(),
    )
      .andThen((r) => r)
      .orElse((f) => {
        log.warn("enrich attempt failed", {
          enricher: e.enricher,
          file: basename(e.path),
          scope: f.scope,
          err: f.message,
        });
        return okAsync<EnrichOutcome>({ status: "retry", note: describe(f) });
      })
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
