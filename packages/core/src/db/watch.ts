import { and, eq, inArray } from "drizzle-orm";
import type { ImdbId } from "@skoop/contract";
import type { Db } from "./index";
import { type WatchRow, watch, watchHidden } from "./schema";
import { attempt, type R } from "@skoop/std/result";

const SCOPE = "db.watch";
const now = () => Temporal.Now.instant();

// Jellyfin's resume rules, roughly: a glance is not a watch, and stopping in
// the credits is finishing.
const MIN_SECONDS = 120;
const MIN_RATIO = 0.05;
const DONE_RATIO = 0.9;
const CREDITS_SECONDS = 180;

export type Verdict = { watched: true } | { position: number } | undefined;

// What a playback report means for the row; `undefined` is "leave it alone".
export const judge = (position: number, duration?: number): Verdict => {
  if (!Number.isFinite(position) || position < MIN_SECONDS) return undefined;
  if (duration === undefined || !Number.isFinite(duration) || duration <= 0) return { position: Math.floor(position) };
  if (position < duration * MIN_RATIO) return undefined;
  if (position >= duration * DONE_RATIO || duration - position <= CREDITS_SECONDS) return { watched: true };
  return { position: Math.floor(position) };
};

// Episode keys ("S01E02") in the order to watch them: specials, season 0, last.
export const byAiring = (a: string, b: string) =>
  Number(a.startsWith("S00")) - Number(b.startsWith("S00")) || a.localeCompare(b);

// The episode to offer next: the one left partway most recently, else the
// first on disk not yet finished. Nothing watched means nothing to offer, so
// callers fall back to whatever they did before.
export const nextUp = (
  owned: readonly string[],
  rows: readonly Pick<WatchRow, "key" | "position" | "watched" | "updatedAt">[],
): string | undefined => {
  const have = new Set(owned);
  const partway = rows
    .filter((r) => !r.watched && r.position > 0 && have.has(r.key))
    .toSorted((a, b) => b.updatedAt.epochMilliseconds - a.updatedAt.epochMilliseconds)[0];
  if (partway) return partway.key;
  const watched = new Set(rows.filter((r) => r.watched).map((r) => r.key));
  return watched.size === 0 ? undefined : owned.toSorted(byAiring).find((k) => !watched.has(k));
};

// Continue watching: titles on disk with a movie left partway or a series
// with an episode to offer next, most recently touched first. One taken off
// the row stays off until it is touched again.
export const resume = (
  rows: readonly Pick<WatchRow, "imdbId" | "key" | "position" | "watched" | "updatedAt">[],
  next: Readonly<Record<string, string>>,
  hidden: readonly { imdbId: string; hiddenAt: Temporal.Instant }[],
  onDisk: ReadonlySet<string>,
): string[] => {
  const hiddenAt = new Map(hidden.map((h) => [h.imdbId, h.hiddenAt]));
  const latest = new Map<string, Temporal.Instant>();
  for (const r of rows) {
    const counts = r.key === "movie" ? !r.watched && r.position > 0 : next[r.imdbId] !== undefined;
    const seen = latest.get(r.imdbId);
    if (counts && onDisk.has(r.imdbId) && (!seen || Temporal.Instant.compare(r.updatedAt, seen) > 0))
      latest.set(r.imdbId, r.updatedAt);
  }
  return [...latest]
    .filter(([id, at]) => {
      const h = hiddenAt.get(id);
      return h === undefined || Temporal.Instant.compare(at, h) > 0;
    })
    .toSorted(([, a], [, b]) => Temporal.Instant.compare(b, a))
    .map(([id]) => id);
};

export const listWatch = (db: Db, userId: number): R<WatchRow[]> =>
  attempt(SCOPE, () => db.select().from(watch).where(eq(watch.userId, userId)).all());

// The row after a playback report, or `undefined` when the report changed nothing.
export const putProgress = (
  db: Db,
  userId: number,
  imdbId: ImdbId,
  key: string,
  position: number,
  duration?: number,
): R<WatchRow | undefined> =>
  attempt(SCOPE, () => {
    const verdict = judge(position, duration);
    if (verdict === undefined) return undefined;
    const set =
      "watched" in verdict
        ? { watched: true, position: 0, duration: duration ?? null, updatedAt: now() }
        : { watched: false, position: verdict.position, duration: duration ?? null, updatedAt: now() };
    return db
      .insert(watch)
      .values({ userId, imdbId, key, ...set })
      .onConflictDoUpdate({ target: [watch.userId, watch.imdbId, watch.key], set })
      .returning()
      .get();
  });

// Rows brought over from another player. Anything the user already did in
// Skoop wins, so an existing row is left alone. Returns how many landed.
export const importProgress = (
  db: Db,
  userId: number,
  rows: readonly {
    imdbId: ImdbId;
    key: string;
    position: number;
    duration?: number;
    watched: boolean;
    updatedAt?: Temporal.Instant;
  }[],
): R<number> =>
  attempt(SCOPE, () => {
    if (rows.length === 0) return 0;
    return db
      .insert(watch)
      .values(
        rows.map((r) => ({
          userId,
          imdbId: r.imdbId,
          key: r.key,
          position: r.position,
          duration: r.duration ?? null,
          watched: r.watched,
          updatedAt: r.updatedAt ?? now(),
        })),
      )
      .onConflictDoNothing()
      .returning({ key: watch.key })
      .all().length;
  });

// A manual mark. Unwatched is the absence of a row.
export const setWatched = (
  db: Db,
  userId: number,
  imdbId: ImdbId,
  keys: readonly string[],
  watched_: boolean,
): R<void> =>
  attempt(SCOPE, () => {
    if (keys.length === 0) return;
    if (!watched_) {
      db.delete(watch)
        .where(and(eq(watch.userId, userId), eq(watch.imdbId, imdbId), inArray(watch.key, [...keys])))
        .run();
      return;
    }
    const set = { watched: true, position: 0, updatedAt: now() };
    db.insert(watch)
      .values(keys.map((key) => ({ userId, imdbId, key, ...set })))
      .onConflictDoUpdate({ target: [watch.userId, watch.imdbId, watch.key], set })
      .run();
  });

// Take a title off Continue watching. Hiding again moves the stamp forward.
export const hideWatch = (db: Db, userId: number, imdbId: ImdbId): R<void> =>
  attempt(SCOPE, () => {
    const set = { hiddenAt: now() };
    db.insert(watchHidden)
      .values({ userId, imdbId, ...set })
      .onConflictDoUpdate({ target: [watchHidden.userId, watchHidden.imdbId], set })
      .run();
  });

export const listHidden = (db: Db, userId: number): R<{ imdbId: ImdbId; hiddenAt: Temporal.Instant }[]> =>
  attempt(SCOPE, () =>
    db
      .select({ imdbId: watchHidden.imdbId, hiddenAt: watchHidden.hiddenAt })
      .from(watchHidden)
      .where(eq(watchHidden.userId, userId))
      .all(),
  );
