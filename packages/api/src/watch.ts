import type { BunRequest } from "bun";
import { type MediaItem, WatchReport, WatchMark, PlaybackEvent } from "@skoop/contract";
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
  putProgress,
  setWatched,
} from "@skoop/core";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { body, imdbOf, me, target } from "./http";
import { lift, okAsync, type RA, ResultAsync } from "@skoop/std/result";

const PLAYBACK_LEVEL: Record<T.PlaybackEvent["event"], Level> = {
  start: "info",
  first_frame: "info",
  stall: "warn",
  fallback: "warn",
  error: "error",
  end: "info",
};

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
