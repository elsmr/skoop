import type { Images } from "../adapters";
import { type Db, getItem, upsertItem } from "../db";
import { log } from "../log";
import {
  okAsync,
  type RA,
  settle,
  type Episode,
  type ImdbId,
  type Kind,
  type MediaItem,
  type Metadata,
  type MetadataService,
} from "@skoop/contract";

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

export const metadataService = (providers: Metadata[]): MetadataService => {
  const as = (imdbId: ImdbId, kind: Kind) =>
    settle(
      providers.filter((p) => supports(p, kind)).map((p) => p.get(imdbId, kind)),
      log.failure,
    ).map((items) => {
      const found = items.filter((i): i is MediaItem => i !== undefined);
      return found.length ? found.reduce(merge) : undefined;
    });
  // Kind unknown: asked as a movie first. A provider that does not care
  // about kind answers either way and names the real one, which is then
  // asked for properly so the typed providers contribute too.
  const get = (imdbId: ImdbId, kind?: Kind): RA<MediaItem | undefined> =>
    kind
      ? as(imdbId, kind)
      : as(imdbId, "movie").andThen((item) =>
          item === undefined ? as(imdbId, "series") : item.kind === "movie" ? okAsync(item) : as(imdbId, item.kind),
        );
  return {
    // Provider order is preserved in the merged list so the configured favourite
    // ranks first when titles tie.
    search: (query, kind) =>
      settle(
        providers.filter((p) => supports(p, kind)).map((p) => p.search(query, kind)),
        log.failure,
      ).map(mergeAll),
    get,
    fresh: get,
    episodes: (imdbId) =>
      providers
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
export const cached = (db: Db, meta: MetadataService, images?: Images): MetadataService => {
  const save = (item: MediaItem | undefined, prev?: MediaItem): RA<MediaItem | undefined> =>
    item === undefined
      ? okAsync(undefined)
      : (images ? images.store(item, prev) : okAsync(item)).andTee((it) =>
          upsertItem(db, it).mapErr((f) => log.failure(f, "error")),
        );
  const fresh = (imdbId: ImdbId, kind?: Kind) =>
    meta.get(imdbId, kind).andThen((item) =>
      item === undefined
        ? okAsync(undefined)
        : getItem(db, imdbId)
            .asyncAndThen((prev) => save(item, prev))
            .orElse(() => save(item)),
    );
  return {
    ...meta,
    get: (imdbId, kind) => getItem(db, imdbId).asyncAndThen((hit) => (hit ? okAsync(hit) : fresh(imdbId, kind))),
    fresh,
  };
};

export { confident, plausible } from "../vocabulary/match";
