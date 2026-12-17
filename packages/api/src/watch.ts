import type { MediaItem } from "@skoop/contract";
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
import { me } from "./http";
import type { Handlers } from "./ops";
import { lift, okAsync, type RA, ResultAsync } from "@skoop/std/result";

const PLAYBACK_LEVEL: Record<T.PlaybackEvent["event"], Level> = {
  start: "info",
  first_frame: "info",
  stall: "warn",
  fallback: "warn",
  error: "error",
  end: "info",
};

export const watchHandlers = (
  ctx: Ctx,
): Pick<Handlers, "watchState" | "markTitle" | "reportWatch" | "playbackEvent"> => {
  const { pl, db, item } = ctx;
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
    watchState: ({ caller }) => me(caller).andThen(watchState),
    markTitle: ({ caller, params, body: m }) =>
      me(caller)
        .andThen((userId) =>
          "hidden" in m
            ? lift(hideWatch(db, userId, params.imdb))
            : keysOnDisk(params.imdb, m.season).andThen((keys) =>
                lift(setWatched(db, userId, params.imdb, keys, m.watched)),
              ),
        )
        .map(() => ({})),
    reportWatch: ({ caller, params: { imdb, key }, body: r }) =>
      me(caller)
        .andThen((userId) =>
          "watched" in r
            ? lift(setWatched(db, userId, imdb, [key], r.watched))
            : lift(putProgress(db, userId, imdb, key, r.position, r.duration)),
        )
        .map(() => ({})),
    playbackEvent: ({ params: { imdb, key }, body: e }) => {
      // Once per playback: a primary-key read, so the session reads as a title, not an id.
      const title =
        e.event === "start"
          ? getItem(db, imdb)
              .map((i) => i?.title)
              .unwrapOr(undefined)
          : undefined;
      log[PLAYBACK_LEVEL[e.event]](`playback ${e.event}`, { imdb, key, title, ...e });
      return okAsync({});
    },
  };
};
