import type { Images } from "../adapters";
import { type Db, getAnswers, getItem, upsertItem } from "../db";
import type { Answers } from "../db/schema";
import { log } from "../log";
import type { Episode, ImdbId, Kind, MediaItem, Metadata } from "@skoop/contract";
import { fromSafe, ok, okAsync, type RA, settle } from "@skoop/std/result";

// Later providers only fill gaps; the first provider that knows the item
// decides its identity.
export const merge = (a: MediaItem, b: MediaItem): MediaItem => ({
  ...a,
  year: a.year ?? b.year,
  runtimeMin: a.runtimeMin ?? b.runtimeMin,
  overview: a.overview ?? b.overview,
  tagline: a.tagline ?? b.tagline,
  poster: a.poster ?? b.poster,
  backdrop: a.backdrop ?? b.backdrop,
  thumb: a.thumb ?? b.thumb,
  ratings: a.ratings || b.ratings ? { ...b.ratings, ...a.ratings } : undefined,
  genres: a.genres?.length ? a.genres : b.genres,
  language: a.language ?? b.language,
  cast: a.cast?.length ? a.cast : b.cast,
  directors: a.directors?.length ? a.directors : b.directors,
  status: a.status ?? b.status,
  released: a.released || b.released ? { ...b.released, ...a.released } : undefined,
  ids: { ...b.ids, ...a.ids },
});

const mergeAll = (lists: MediaItem[][]): MediaItem[] => {
  const byId = lists.flat().reduce((acc, item) => {
    const seen = acc.get(item.imdbId);
    return acc.set(item.imdbId, seen ? merge(seen, item) : item);
  }, new Map<ImdbId, MediaItem>());
  return [...byId.values()];
};

const supports = (p: Metadata, kind?: Kind) => kind === undefined || p.kinds.includes(kind);

type Lookup = { item?: MediaItem; answered: Answers };

// Reads the providers at each call: a key saved in the app adds one.
export const metadataService = (from: { metadata: Metadata[] }) => {
  const as = (imdbId: ImdbId, kind: Kind): RA<Lookup> =>
    fromSafe(
      Promise.all(
        from.metadata
          .filter((p) => supports(p, kind))
          .map((p) =>
            p.get(imdbId, kind).match(
              (item) => ({ name: p.name, answer: { item } }),
              (f) => (log.failure(f), { name: p.name, answer: undefined }),
            ),
          ),
      ),
    ).map((rs) => {
      const at = Temporal.Now.instant().toString();
      const found = rs.flatMap((r) => (r.answer?.item ? [r.answer.item] : []));
      const item = found.length ? found.reduce(merge) : undefined;
      return {
        // A movie nobody credits a director for keeps `[]`, so the row reads
        // as asked and is not read again for them.
        item: item?.kind === "movie" ? { ...item, directors: item.directors ?? [] } : item,
        answered: Object.fromEntries(
          rs.flatMap((r) => (r.answer ? [[r.name, { at, found: r.answer.item !== undefined }]] : [])),
        ),
      };
    });
  // Kind unknown: asked as a movie first. A provider that does not care
  // about kind answers either way and names the real one, which is then
  // asked for properly so the typed providers contribute too.
  const lookup = (imdbId: ImdbId, kind?: Kind): RA<Lookup> =>
    kind
      ? as(imdbId, kind)
      : as(imdbId, "movie").andThen((r) =>
          r.item === undefined ? as(imdbId, "series") : r.item.kind === "movie" ? okAsync(r) : as(imdbId, r.item.kind),
        );
  const get = (imdbId: ImdbId, kind?: Kind): RA<MediaItem | undefined> => lookup(imdbId, kind).map((r) => r.item);
  return {
    // Provider order is preserved in the merged list so the configured favourite
    // ranks first when titles tie.
    search: (query: string, kind?: Kind) =>
      settle(
        from.metadata.filter((p) => supports(p, kind)).map((p) => p.search(query, kind)),
        log.failure,
      ).map(mergeAll),
    get,
    fresh: get,
    lookup,
    names: (kind: Kind) => from.metadata.filter((p) => supports(p, kind)).map((p) => p.name),
    episodes: (imdbId: ImdbId) =>
      from.metadata
        .filter((p) => supports(p, "series"))
        .reduce<RA<Episode[]>>(
          (acc, p) =>
            acc.andThen((eps) =>
              eps.length ? okAsync(eps) : p.episodes(imdbId).orElse((f) => (log.failure(f), okAsync([]))),
            ),
          okAsync([]),
        ),
  };
};

// Identity by IMDb id never changes, so `download` is served from the items table
// once seen; `fresh` forces a provider round-trip. Search hits are not
// cached: they can be partial (no runtime) and `download` must stay complete.
// Episodes are the one thing that grows, so they are not cached either.
// The images travel with the item: stored before the row is written, kept
// from the previous row when a provider round-trip finds them unchanged.
// Without a store the provider URLs are saved as they are.
export const cached = (db: Db, meta: ReturnType<typeof metadataService>, images?: Images) => {
  const save = ({ item, answered }: Lookup, prev?: MediaItem): RA<MediaItem | undefined> =>
    item === undefined
      ? okAsync(undefined)
      : (images ? images.store(item, prev) : okAsync(item)).andTee((it) =>
          upsertItem(db, it, answered).mapErr((f) => log.failure(f, "error")),
        );
  const fresh = (imdbId: ImdbId, kind?: Kind) =>
    meta.lookup(imdbId, kind).andThen((r) =>
      r.item === undefined
        ? okAsync(undefined)
        : getItem(db, imdbId)
            .asyncAndThen((prev) => save(r, prev))
            .orElse(() => save(r)),
    );
  return {
    ...meta,
    get: (imdbId: ImdbId, kind?: Kind) =>
      getItem(db, imdbId).asyncAndThen((hit) => (hit ? okAsync(hit) : fresh(imdbId, kind))),
    fresh,
    // Providers for `kind` that have not answered for the stored row, which
    // asking again could change; undefined when the row does not say. A movie
    // stored before directors were read has been asked by none of them.
    unanswered: (imdbId: ImdbId, kind: Kind): string[] | undefined =>
      getItem(db, imdbId)
        .andThen((i) =>
          i?.kind === "movie" && i.directors === undefined
            ? ok(meta.names(kind))
            : getAnswers(db, imdbId).map((a) =>
                a === undefined ? undefined : meta.names(kind).filter((n) => !(n in a)),
              ),
        )
        .unwrapOr(undefined),
  };
};

export { confident, plausible } from "../vocabulary/match";
