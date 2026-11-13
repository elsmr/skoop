import { type Db, emit, getItem, updateFollow } from "../db";
import {
  dayOf,
  nextCheck,
  parseScope,
  type Plan,
  planFollow,
  releasableAt,
  satisfied,
  type Scope,
  startOf,
} from "../plan/scope";
import { owned, type Roots } from "../plan/library";
import type { Episode, MediaItem, Follow, Download } from "@skoop/contract";
import type { Want } from "../plan/wants";
import { errAsync, fail, type Failure, lift, okAsync, type R, type RA, ResultAsync, traverse } from "@skoop/std/result";

export type FollowConfig = { movie_wait_days: Temporal.Duration; check_hours: Temporal.Duration };

// What the runner needs from the pipeline. `grab` returns the download, or a
// reason nothing was added (no acceptable release, disk full); several when a
// season comes episode by episode.
export type FollowDeps = {
  fresh: (imdbId: MediaItem["imdbId"]) => RA<MediaItem | undefined>;
  episodes: (imdbId: MediaItem["imdbId"]) => RA<Episode[]>;
  inFlight: (imdbId: MediaItem["imdbId"]) => R<(string | null)[]>;
  grab: (want: Want, follow: Follow) => RA<({ download: Download } | { reason: string })[]>;
  lib: Roots;
  config: FollowConfig;
};

export type FollowResult = { follow: Follow; downloads: Download[]; notes: string[] };

// Still ahead of us, by the calendar.
const pending = (d: string | null | undefined, now: Temporal.Instant) =>
  d !== null && d !== undefined && Temporal.PlainDate.compare(d, dayOf(now)) > 0;

// A movie is re-read from metadata until it is releasable (digital dates
// get announced late); a show only when nothing is wanted, which is when
// "ended" would matter.
const itemFor = (db: Db, deps: FollowDeps, f: Follow, now: Temporal.Instant): RA<MediaItem | undefined> =>
  lift(getItem(db, f.imdbId)).andThen((cached) => {
    const preRelease = cached?.kind === "movie" && (f.releasableAt === null || pending(f.releasableAt, now));
    return cached && !preRelease ? okAsync(cached) : deps.fresh(f.imdbId).map((fresh) => fresh ?? cached);
  });

export type Preview = { releasableAt?: string; plan: Plan };

// What a follow would do right now, without creating it or adding anything.
export const previewFollow = (
  deps: Pick<FollowDeps, "episodes" | "inFlight" | "lib" | "config">,
  item: MediaItem,
  scope: Scope,
  now = Temporal.Now.instant(),
): RA<Preview> => {
  const releasable = releasableAt(item, deps.config.movie_wait_days);
  const empty: Plan = { wants: [], notes: [], covered: [], missing: true };
  if (pending(releasable, now))
    return okAsync({ releasableAt: releasable, plan: { ...empty, notes: [`waits for release ${releasable}`] } });
  return ResultAsync.combine([
    item.kind === "movie" ? okAsync<Episode[]>([]) : deps.episodes(item.imdbId),
    owned(deps.lib, item),
    lift(deps.inFlight(item.imdbId)),
  ]).map(([episodes, have, active]) => ({
    releasableAt: releasable,
    plan: planFollow({
      scope,
      follow: { since: scope.kind === "new" ? dayOf(now).toString() : null },
      item,
      episodes,
      have,
      active,
      today: dayOf(now),
    }),
  }));
};

export const runFollow = (db: Db, deps: FollowDeps, f: Follow, now = Temporal.Now.instant()): RA<FollowResult> => {
  const event = (type: string, payload: Record<string, unknown>, downloadId?: number) =>
    emit(db, `follow.${type}`, { follow: f.id, scope: f.scope, ...payload }, downloadId);
  const settle = (
    patch: Parameters<typeof updateFollow>[2],
    downloads: Download[],
    notes: string[],
  ): RA<FollowResult> =>
    lift(updateFollow(db, f.id, { ...patch, lastCheckedAt: now })).map((follow) => ({ follow, downloads, notes }));
  const retry = (f2: Failure) =>
    settle(
      { nextAt: now.add(deps.config.check_hours), lastError: `${f2.scope}: ${f2.message}` },
      [],
      [`${f2.scope}: ${f2.message}`],
    );

  return lift(parseScope(f.scope)).andThen((scope) =>
    itemFor(db, deps, f, now)
      .andThen((item) => (item ? okAsync(item) : errAsync(fail("follow", `item ${f.imdbId} unknown to metadata`))))
      .andThen((item) => {
        const releasable = releasableAt(item, deps.config.movie_wait_days) ?? null;
        if (releasable !== null && pending(releasable, now))
          return settle(
            { releasableAt: releasable, nextAt: startOf(releasable), lastError: null },
            [],
            [`waits for release ${releasable}`],
          );
        return ResultAsync.combine([
          item.kind === "movie" ? okAsync<Episode[]>([]) : deps.episodes(item.imdbId),
          owned(deps.lib, item),
          lift(deps.inFlight(item.imdbId)),
        ]).andThen(([episodes, have, active]) => {
          const plan = planFollow({ scope, follow: f, item, episodes, have, active, today: dayOf(now) });
          if (satisfied(scope, item, plan))
            return lift(event("done", { title: item.title })).andThen(() =>
              settle({ state: "done", releasableAt: releasable, wantingSince: null, lastError: null }, [], ["done"]),
            );
          return traverse(plan.wants, (w) => deps.grab(w, f)).andThen((grabbed) => {
            const outcomes = grabbed.flat();
            const downloads = outcomes.flatMap((o) => ("download" in o ? [o.download] : []));
            const reasons = outcomes.flatMap((o) => ("reason" in o ? [o.reason] : []));
            const nextAt = nextCheck(
              {
                wants: plan.wants,
                covered: plan.covered,
                releasableAt: releasable,
                check: deps.config.check_hours,
              },
              now,
            );
            const wanting = plan.wants.length > 0 && downloads.length === 0;
            return traverse(downloads, (j) => lift(event("grabbed", { title: j.release.title }, j.id))).andThen(() =>
              settle(
                {
                  nextAt,
                  releasableAt: releasable,
                  wantingSince: wanting
                    ? f.wantingSince === null
                      ? now
                      : Temporal.Instant.from(f.wantingSince)
                    : null,
                  ...(downloads.length ? { lastFoundAt: now } : {}),
                  lastError: reasons.length ? reasons.join("; ") : null,
                },
                downloads,
                [...plan.notes, ...reasons],
              ),
            );
          });
        });
      })
      .orElse(retry),
  );
};

// Sequential: one indexer budget, one disk. A DB failure aborts the pass.
export const runFollows = (
  db: Db,
  deps: FollowDeps,
  follows: Follow[],
  now = Temporal.Now.instant(),
): RA<FollowResult[]> => traverse(follows, (f) => runFollow(db, deps, f, now));
