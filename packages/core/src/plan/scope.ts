import type { Episode, FollowState, MediaItem } from "@skoop/contract";
import type { Want } from "./wants";
import { key, MOVIE, seasonKey } from "./library";
import { planWants, type WantPlan } from "./wants";
import { err, fail, ok, type R } from "@skoop/std/result";

export type Scope =
  | { kind: "movie" }
  | { kind: "new" }
  | { kind: "all" }
  | { kind: "from"; season: number }
  | { kind: "season"; season: number }
  | { kind: "episode"; season: number; episode: number };

export const scopeText = (s: Scope): string => {
  switch (s.kind) {
    case "movie":
      return "*";
    case "new":
    case "all":
      return s.kind;
    case "from":
      return `from:${seasonKey(s.season)}`;
    case "season":
      return seasonKey(s.season);
    case "episode":
      return key(s.season, s.episode);
  }
};

export const parseScope = (raw: string): R<Scope> => {
  if (raw === "*") return ok({ kind: "movie" });
  if (raw === "new" || raw === "all") return ok({ kind: raw });
  const from = raw.match(/^from:S(\d+)$/);
  if (from) return ok({ kind: "from", season: Number(from[1]) });
  const ep = raw.match(/^S(\d+)(?:E(\d+))?$/);
  if (ep) {
    const season = Number(ep[1]);
    return ok(ep[2] === undefined ? { kind: "season", season } : { kind: "episode", season, episode: Number(ep[2]) });
  }
  return err(fail("follow", `bad scope '${raw}'`));
};

export const scopeLabel = (s: Scope): string => {
  switch (s.kind) {
    case "movie":
      return "movie";
    case "new":
      return "new episodes";
    case "all":
      return "everything";
    case "from":
      return `from ${seasonKey(s.season)}`;
    case "season":
    case "episode":
      return scopeText(s);
  }
};

const after = (a: string | undefined, b: Temporal.PlainDateLike | null) =>
  a !== undefined && b !== null && Temporal.PlainDate.compare(a, b) > 0;

// The episodes a scope covers. `since` is the follow date for "new": only
// what airs after it counts; an unknown air date is not "after".
export const scopedEpisodes = (scope: Scope, since: string | null, episodes: Episode[]): Episode[] => {
  switch (scope.kind) {
    case "movie":
      return [];
    case "all":
      return episodes;
    case "new":
      return episodes.filter((e) => after(e.aired, since));
    case "from":
      return episodes.filter((e) => e.season >= scope.season);
    case "season":
      return episodes.filter((e) => e.season === scope.season);
    case "episode":
      return episodes.filter((e) => e.season === scope.season && e.episode === scope.episode);
  }
};

const earliest = (ds: (string | undefined)[]) =>
  ds.filter((d): d is string => d !== undefined).toSorted(Temporal.PlainDate.compare)[0];

// When a non-cam copy of a movie can exist. Digital or disc date when known;
// otherwise the theatrical date plus the usual window. Nothing known: now.
export const releasableAt = (item: MediaItem, wait: Temporal.Duration): string | undefined => {
  if (item.kind !== "movie") return undefined;
  const r = item.released;
  return (
    earliest([r?.digital, r?.physical]) ?? (r?.theatrical && Temporal.PlainDate.from(r.theatrical).add(wait).toString())
  );
};

export type Plan = WantPlan & { covered: Episode[]; missing: boolean };

// The wants a follow produces right now, from the same facts `download` uses.
export const planFollow = (input: {
  scope: Scope;
  follow: { since: string | null; skip?: number[] };
  item: MediaItem;
  episodes: Episode[];
  have: Set<string>;
  active: (string | null)[];
  today: Temporal.PlainDate;
}): Plan => {
  const { scope, item, have, active, today } = input;
  const reach = scopedEpisodes(scope, input.follow.since, input.episodes);
  const skip = input.follow.skip ?? [];
  const covered = reach.filter((e) => !skip.includes(e.season));
  const plan = planWants({
    item,
    episodes: covered,
    have,
    active,
    seasons: scope.kind === "season" || scope.kind === "episode" ? [scope.season] : undefined,
    episode: scope.kind === "episode" ? scope.episode : undefined,
    replace: false,
    today,
    packs: reach.length === input.episodes.length || scope.kind === "season" || scope.kind === "from",
  });
  const missing = item.kind === "movie" ? !have.has(MOVIE) : covered.some((e) => !have.has(key(e.season, e.episode)));
  return { ...plan, covered, missing };
};

// What deleting a season does to a follow: one of only that season (or an
// episode of it) is done; one reaching further skips it from now on. "new"
// reaches whatever airs next, which may be in that season.
export const skipSeason = (
  scope: Scope,
  skip: number[],
  season: number,
): { state: "done" } | { skip: number[] } | undefined => {
  if (scope.kind === "movie" || skip.includes(season)) return undefined;
  if (scope.kind === "season" || scope.kind === "episode")
    return scope.season === season ? { state: "done" } : undefined;
  if (scope.kind === "from" && season < scope.season) return undefined;
  return { skip: [...skip, season].toSorted((a, b) => a - b) };
};

// Done means the scope is on disk (not merely grabbed: a failed download must
// re-want). Open-ended scopes also need the show to be over.
export const satisfied = (scope: Scope, item: MediaItem, plan: Plan): boolean => {
  if (plan.missing) return false;
  switch (scope.kind) {
    case "movie":
    case "season":
    case "episode":
      return true;
    case "new":
    case "all":
    case "from":
      return item.status === "ended" && plan.covered.length > 0;
  }
};

const FRESH = Temporal.Duration.from({ days: 14 });
const HOURLY = Temporal.Duration.from({ hours: 1 });
const DAILY = Temporal.Duration.from({ days: 1 });

// Days are UTC days: air dates carry no zone, and a wake-up at "that day's
// midnight" only needs to be on the right side of it. An Instant refuses to
// add days (their length depends on a zone), so day-sized waits go via UTC.
export const dayOf = (i: Temporal.Instant) => i.toZonedDateTimeISO("UTC").toPlainDate();
export const later = (i: Temporal.Instant, d: Temporal.Duration) => i.toZonedDateTimeISO("UTC").add(d).toInstant();
export const startOf = (d: string) => Temporal.PlainDate.from(d).toZonedDateTime("UTC").toInstant();

// Something published in the last two weeks is worth an hourly look; after
// that torrents trickle in and `check` is plenty. With nothing to want yet,
// wake for the next air date (or daily, so schedule changes show up).
export const nextCheck = (
  input: { wants: Want[]; covered: Episode[]; releasableAt: string | null; check: Temporal.Duration },
  now: Temporal.Instant,
): Temporal.Instant => {
  const today = dayOf(now);
  const fresh = (d: string | undefined) =>
    d !== undefined &&
    Temporal.PlainDate.compare(d, today) <= 0 &&
    Temporal.PlainDate.compare(d, today.subtract(FRESH)) >= 0;
  if (input.wants.length > 0) {
    const recent =
      fresh(input.releasableAt ?? undefined) ||
      input.wants.some((w) =>
        input.covered.some(
          (e) => (w.episode === undefined || e.episode === w.episode) && e.season === w.season && fresh(e.aired),
        ),
      );
    return now.add(recent ? HOURLY : input.check);
  }
  const upcoming = earliest(
    [input.releasableAt ?? undefined, ...input.covered.map((e) => e.aired)].filter((d) => after(d, today)),
  );
  const daily = later(now, DAILY);
  const wake = upcoming ? startOf(upcoming) : daily;
  return Temporal.Instant.compare(wake, daily) < 0 ? wake : daily;
};

export const isStale = (
  f: { state: FollowState; wantingSince: string | null },
  stale: Temporal.Duration,
  now: Temporal.Instant,
): boolean =>
  f.state === "active" &&
  f.wantingSince !== null &&
  Temporal.Instant.compare(later(Temporal.Instant.from(f.wantingSince), stale), now) < 0;
