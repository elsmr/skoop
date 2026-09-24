import type { BunRequest } from "bun";
import {
  log,
  type Level,
  hideWatch,
  listHidden,
  listWatch,
  nextUp,
  resume,
  seasonKey,
  filesOf,
  getItem,
  libraryIds,
  lift,
  type MediaItem,
  okAsync,
  putProgress,
  type RA,
  ResultAsync,
  setWatched,
} from "@skoop/core";
import * as v from "valibot";
import type * as T from "./types";
import type { Ctx } from "./api";
import { body, imdbOf, me, positive, target } from "./http";

const WatchReport = v.union([
  v.object({ position: v.pipe(v.number(), v.minValue(0)), duration: v.optional(v.pipe(v.number(), v.minValue(0))) }),
  v.object({ watched: v.boolean() }),
]);
// Short strings only: all of it goes into a log line.
const Said = v.pipe(v.string(), v.maxLength(300));
const PlaybackEvent = v.object({
  event: v.picklist(["start", "first_frame", "stall", "fallback", "error", "end"]),
  source: v.picklist(["direct", "hls"]),
  position: v.optional(v.pipe(v.number(), v.minValue(0))),
  ms: v.optional(v.pipe(v.number(), v.minValue(0))),
  code: v.optional(Said),
  message: v.optional(Said),
  video: v.optional(Said),
  audio: v.optional(Said),
  decoder: v.optional(Said),
});
const PLAYBACK_LEVEL: Record<T.PlaybackEvent["event"], Level> = {
  start: "info",
  first_frame: "info",
  stall: "warn",
  fallback: "warn",
  error: "error",
  end: "info",
};
const WatchMark = v.union([
  v.object({ watched: v.boolean(), season: v.optional(positive) }),
  v.object({ hidden: v.literal(true) }),
]);

export const watchRoutes = (ctx: Ctx) => {
  const { pl, db, guard, respond, item } = ctx;
  const keysOnDisk = (imdbId: MediaItem["imdbId"], season?: number): RA<string[]> =>
    item(imdbId)
      .andThen((i) => filesOf(pl.lib, i))
      .map((fs) => fs.map((f) => f.key).filter((k) => season === undefined || k.startsWith(seasonKey(season))));
  const watchState = (userId: number): RA<T.WatchState> =>
    ResultAsync.combine([lift(listWatch(db, userId)), lift(listHidden(db, userId)), libraryIds(pl.lib)]).andThen(
      ([rows, hidden, onDisk]) => {
        const series = [...new Set(rows.filter((r) => r.key !== "movie").map((r) => r.imdbId))];
        return ResultAsync.combine(
          series.map((id) =>
            keysOnDisk(id)
              .orElse(() => okAsync([]))
              .map(
                (owned) =>
                  [
                    id,
                    nextUp(
                      owned,
                      rows.filter((r) => r.imdbId === id),
                    ),
                  ] as const,
              ),
          ),
        ).map((pairs) => {
          const next = Object.fromEntries(pairs.flatMap(([id, k]) => (k === undefined ? [] : [[id, k]])));
          return {
            rows: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toString() })),
            next,
            hidden: Object.fromEntries(hidden.map((h) => [h.imdbId, h.hiddenAt.toString()])),
            resume: resume(rows, next, hidden, onDisk),
          };
        });
      },
    );
  return {
    "/api/watch": {
      GET: guard("watch", (_req, _srv, caller) => respond(me(caller).andThen(watchState))),
    },
    "/api/watch/:imdb": {
      PUT: guard("watch", (req: BunRequest<"/api/watch/:imdb">, _srv, caller) =>
        respond(
          ResultAsync.combine([me(caller), lift(imdbOf(req.params.imdb)), body(req, WatchMark)])
            .andThen(([userId, id, m]) =>
              "hidden" in m
                ? lift(hideWatch(db, userId, id))
                : keysOnDisk(id, m.season).andThen((keys) => lift(setWatched(db, userId, id, keys, m.watched))),
            )
            .map(() => ({})),
        ),
      ),
    },
    "/api/watch/:imdb/:key": {
      PUT: guard("watch", (req: BunRequest<"/api/watch/:imdb/:key">, _srv, caller) =>
        respond(
          ResultAsync.combine([me(caller), target(req.params), body(req, WatchReport)])
            .andThen(([userId, [id, key], r]) =>
              "watched" in r
                ? lift(setWatched(db, userId, id, [key], r.watched))
                : lift(putProgress(db, userId, id, key, r.position, r.duration)),
            )
            .map(() => ({})),
        ),
      ),
    },
    "/api/playback/:imdb/:key": {
      POST: guard("watch", (req: BunRequest<"/api/playback/:imdb/:key">) =>
        respond(
          ResultAsync.combine([target(req.params), body(req, PlaybackEvent)]).map(([[imdb, key], e]) => {
            // Once per playback: a primary-key read, so the session reads as a title, not an id.
            const title =
              e.event === "start"
                ? getItem(db, imdb)
                    .map((i) => i?.title)
                    .unwrapOr(undefined)
                : undefined;
            log[PLAYBACK_LEVEL[e.event]](`playback ${e.event}`, { imdb, key, title, ...e });
            return {};
          }),
        ),
      ),
    },
  };
};
