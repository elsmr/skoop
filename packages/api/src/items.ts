import { type Enrichment, LibraryRow, type MediaItem, parse, SearchHit } from "@skoop/contract";
import {
  log,
  type Images,
  episodeKey,
  seasonKey,
  getItem,
  libraryEntries,
  libraryIds,
  listEnrichments,
  splitQuery,
  type Want,
} from "@skoop/core";
import { probeCache, scanner } from "./scan";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import type { Media } from "./media";
import { subsOf, withoutKeys } from "./downloads";
import { type Handlers, pageOf } from "./ops";
import * as v from "valibot";
import { fromSafe, lift, okAsync, type RA, ResultAsync, traverse } from "@skoop/std/result";

// A library row before it goes out: the title's whole item, for the refresh to judge.
type FullRow = Omit<T.LibraryRow, "item"> & { item?: MediaItem };

export const itemsApi = (ctx: Ctx, files: Media, probes: ReturnType<typeof probeCache>, pictures: Images) => {
  const { pl, db, config, publish, sse, item, essential } = ctx;
  // The facts `download` plans from, laid out for a season grid.
  const itemDetail = (imdbId: MediaItem["imdbId"]): RA<T.ItemDetail> =>
    item(imdbId).andThen((i) =>
      ResultAsync.combine([pl.facts(i), pl.episodeProgress(i)]).map(([{ episodes: eps, have, active }, progress]) => {
        const isActive = (season: number, key: string) =>
          active.includes(null) || active.includes(key) || active.includes(seasonKey(season));
        const seasons = [...new Set(eps.map((e) => e.season))].toSorted((a, b) => a - b);
        return {
          item: i,
          owned: have.size > 0,
          profiles: pl.profiles({ item: i }),
          seasons: seasons.map((season) => ({
            season,
            episodes: eps
              .filter((e) => e.season === season)
              .map((e) => {
                const key = episodeKey(e.season, e.episode);
                return {
                  ...e,
                  key,
                  owned: have.has(key),
                  active: isActive(season, key),
                  progress: progress.get(key),
                };
              }),
          })),
        };
      }),
    );
  // Hits are cut to SearchHit's schema, which leaves out the cast.
  const search = (q: string, kind?: MediaItem["kind"]): RA<T.SearchHit[]> => {
    const { title } = splitQuery(q);
    return ResultAsync.combine([pl.meta.search(title, kind), libraryIds(pl.lib)]).andThen(([items, held]) =>
      lift(parse("reply", v.array(SearchHit))(items.map((i) => ({ ...i, inLibrary: held.has(i.imdbId) })))),
    );
  };
  const candidates = (
    imdbId: MediaItem["imdbId"],
    o: { season?: number; episode?: number; quality?: string },
  ): RA<T.Candidates> =>
    item(imdbId).andThen((i) => {
      const want: Want = { item: i, season: o.season, episode: o.episode };
      return lift(pl.profileFor(want, o.quality)).andThen(({ name }) =>
        pl.search(want, o.quality).andThen((found) =>
          pl
            .downloader()
            .andThen((d) =>
              pl
                .downloadTo(d, want, found.scored.find((s) => !s.rejected)?.release.sizeBytes ?? 0)
                .andThen((dir) => pl.room(d, dir)),
            )
            // No client configured: no download dir to measure.
            .orElse(() => okAsync(undefined))
            .map((free) => ({
              quality: name,
              candidates: found.scored.map(withoutKeys),
              outcomes: found.outcomes,
              reason: found.scored.every((s) => s.rejected) ? pl.emptyReason(found) : undefined,
              free,
              keep: pl.keep,
            })),
        ),
      );
    });
  // A title is read again from the providers only when that could change
  // it: it has no `items` row, its images are missing on disk, or a
  // configured provider has not answered for it (added since, or failed
  // last time). A provider that answered without a field (no Rotten
  // Tomatoes score for a series) is not asked again. A row that does not
  // record who answered falls back to whether a field is missing. At most
  // once per daemon lifetime, in the background, the new listing announced
  // over SSE.
  const refreshed = new Set<MediaItem["imdbId"]>();
  const refresh = (rows: FullRow[]) => {
    const scored = config.metadata.omdb !== undefined || config.metadata.mdblist !== undefined;
    const incomplete = (i: MediaItem) =>
      i.poster === undefined ||
      (config.metadata.tmdb !== undefined && i.thumb === undefined) ||
      i.ratings === undefined ||
      i.genres === undefined ||
      i.cast === undefined ||
      (scored && (i.ratings.rottenTomatoes === undefined || i.ratings.imdb === undefined));
    const unanswered = (r: FullRow, i: MediaItem) => {
      const missing = pl.meta.unanswered(r.imdbId, r.kind);
      return missing === undefined ? incomplete(i) : missing.length > 0;
    };
    const stale = async (r: FullRow) =>
      r.item === undefined || unanswered(r, r.item) || !(await pictures.complete(r.item));
    const run = async () => {
      const fresh = rows.filter((r) => !refreshed.has(r.imdbId));
      const flags = await Promise.all(fresh.map(stale));
      const todo = fresh.filter((_, i) => flags[i]);
      if (todo.length === 0) return;
      for (const r of todo) refreshed.add(r.imdbId);
      await traverse(todo, (r) =>
        pl.meta
          .fresh(r.imdbId, r.kind)
          .orElse((f) => (log.failure(f), okAsync(undefined)))
          // Passed over by the scan: nothing was known of it.
          .andTee((i) => i && r.item === undefined && void fromSafe(scan.title(r.imdbId))),
      ).map(pushLibrary);
    };
    void fromSafe(run());
  };
  // Enrichment rows carry the title they belong to, so their state joins by
  // imdb id whether the file came through a download or a backfill.
  const enrichByTitle = () => {
    const byTitle = Map.groupBy(listEnrichments(db).unwrapOr([]), (e) => e.imdbId);
    const waiting = (rows: Enrichment[]) =>
      rows.filter((e) => essential.has(e.enricher) && (e.state === "pending" || e.state === "failed")).length;
    return (imdbId: MediaItem["imdbId"]) => {
      const rows = byTitle.get(imdbId) ?? [];
      return {
        indexing: waiting(rows) || undefined,
        subs: rows.some((e) => e.enricher === "subtitles") ? subsOf(rows) : undefined,
      };
    };
  };
  // By folder name, so a page is the same rows from one call to the next.
  const fullLibrary = (): RA<FullRow[]> =>
    libraryEntries(pl.lib).map((entries) => {
      const enrichment = enrichByTitle();
      return entries
        .toSorted((a, b) => a.folder.localeCompare(b.folder))
        .map((e) => ({
          ...e,
          ...enrichment(e.imdbId),
          item: getItem(db, e.imdbId).unwrapOr(undefined),
          ...scan.get(e.imdbId),
        }));
    });
  // Rows as they go out: each title cut to what a card shows.
  const cardRows = (rows: FullRow[]): RA<T.LibraryRow[]> => lift(parse("reply", v.array(LibraryRow))(rows));
  const library = (): RA<T.LibraryRow[]> => fullLibrary().andThen(cardRows);
  // Every publish lands here, most with the listing unchanged: only a
  // difference is worth sending the whole library to every client. With nobody
  // listening the last push is forgotten, as whoever connects next fetches it.
  const pushed = { json: "" };
  const pushLibrary = () => {
    if (sse.size() === 0) {
      pushed.json = "";
      return;
    }
    void library().map((rows) => {
      const json = JSON.stringify(rows);
      if (json === pushed.json) return;
      pushed.json = json;
      sse.publish("library", rows);
    });
  };
  // Probing and episode counts run in the background; rows fill in over SSE.
  const scan = scanner(pl, db, probes, pushLibrary);
  // A title organized from a search hit has no row yet; reading it here makes one.
  pl.watchDisk((id) => void item(id).map(() => scan.title(id)));
  // Subtitles land beside a file some time after its import, one language of
  // them while another is still looked for.
  pl.watchEnrich({
    onRow: (e) => {
      if (e.enricher === "subtitles" && e.state !== "skipped") void fromSafe(scan.title(e.imdbId, false));
    },
  });
  const scanned = { started: false };
  return {
    library,
    pushLibrary,
    handlers: {
      searchTitles: ({ query: { q, kind, ...page } }) => search(q, kind).map((hits) => pageOf(hits, page)),
      getTitle: ({ params }) => itemDetail(params.imdb),
      deleteTitle: ({ params }) => item(params.imdb).andThen(pl.deleteTitle).andTee(publish),
      listFiles: ({ params }) => files.files(params.imdb),
      deleteEpisode: ({ params }) =>
        item(params.imdb)
          .andThen((i) => pl.deleteEpisode(i, params.key))
          .andTee(publish),
      deleteSeason: ({ params }) =>
        item(params.imdb)
          .andThen((i) => pl.deleteSeason(i, params.n))
          .andTee(publish),
      locate: ({ params }) => item(params.imdb).andThen(pl.locate),
      findReleases: ({ params, query }) => candidates(params.imdb, query),
      listLibrary: ({ query }) =>
        fullLibrary()
          .andTee((rows) => {
            refresh(rows);
            if (!scanned.started) {
              scanned.started = true;
              void fromSafe(scan.run());
            }
          })
          .andThen((rows) => {
            const { rows: page, total } = pageOf(rows, query);
            return cardRows(page).map((cut) => ({ rows: cut, total }));
          }),
    } satisfies Pick<
      Handlers,
      | "searchTitles"
      | "getTitle"
      | "deleteTitle"
      | "listFiles"
      | "deleteEpisode"
      | "deleteSeason"
      | "locate"
      | "findReleases"
      | "listLibrary"
    >,
  };
};
