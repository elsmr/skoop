import type { BunRequest } from "bun";
import { CandidatesQuery, invalid, type MediaItem, SearchQuery } from "@skoop/contract";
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
import { imdbOf, query } from "./http";
import { errAsync, lift, okAsync, type RA, ResultAsync, traverse } from "@skoop/std/result";

export const itemsApi = (ctx: Ctx, files: Media, probes: ReturnType<typeof probeCache>, pictures: Images) => {
  const { pl, db, config, guard, respond, publish, sse, item, essential } = ctx;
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
  const search = (q: string, kind?: MediaItem["kind"]): RA<T.SearchHit[]> => {
    const { title } = splitQuery(q);
    return ResultAsync.combine([pl.meta.search(title, kind), libraryIds(pl.lib)]).map(([items, held]) =>
      items.map((i) => ({ ...i, inLibrary: held.has(i.imdbId) })),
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
            .andThen(pl.room)
            // No client configured: no download dir to measure.
            .orElse(() => okAsync(undefined))
            .map((free) => ({
              quality: name,
              candidates: found.scored,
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
  const refresh = (rows: T.LibraryRow[]) => {
    const scored = config.metadata.omdb !== undefined || config.metadata.mdblist !== undefined;
    const incomplete = (i: MediaItem) =>
      i.poster === undefined ||
      (config.metadata.tmdb !== undefined && i.thumb === undefined) ||
      i.ratings === undefined ||
      i.genres === undefined ||
      i.cast === undefined ||
      (scored && (i.ratings.rottenTomatoes === undefined || i.ratings.imdb === undefined));
    const unanswered = (r: T.LibraryRow, i: MediaItem) => {
      const missing = pl.meta.unanswered(r.imdbId, r.kind);
      return missing === undefined ? incomplete(i) : missing.length > 0;
    };
    const stale = async (r: T.LibraryRow) =>
      r.item === undefined || unanswered(r, r.item) || !(await pictures.complete(r.item));
    void (async () => {
      const fresh = rows.filter((r) => !refreshed.has(r.imdbId));
      const flags = await Promise.all(fresh.map(stale));
      const todo = fresh.filter((_, i) => flags[i]);
      if (todo.length === 0) return;
      for (const r of todo) refreshed.add(r.imdbId);
      await traverse(todo, (r) =>
        pl.meta.fresh(r.imdbId, r.kind).orElse((f) => (log.failure(f), okAsync(undefined))),
      ).map(pushLibrary);
    })();
  };
  // Enrichment rows carry the title they belong to, so their state joins by
  // imdb id whether the file came through a download or a backfill.
  const enrichByTitle = () => {
    const subs = new Map<string, T.SubsSummary>();
    const waiting = new Map<string, number>();
    for (const e of listEnrichments(db).unwrapOr([])) {
      if (essential.has(e.enricher)) {
        if (e.state === "pending" || e.state === "failed") waiting.set(e.imdbId, (waiting.get(e.imdbId) ?? 0) + 1);
        continue;
      }
      if (e.enricher !== "subtitles") continue;
      const s = subs.get(e.imdbId) ?? { done: 0, pending: 0, failed: 0 };
      if (e.state === "done" || e.state === "skipped") s.done += 1;
      else if (e.state === "pending") s.pending += 1;
      else s.failed += 1;
      subs.set(e.imdbId, s);
    }
    return { subs, waiting };
  };
  const library = (): RA<T.LibraryRow[]> =>
    libraryEntries(pl.lib).map((entries) => {
      const { subs, waiting } = enrichByTitle();
      return entries.map((e) => ({
        ...e,
        indexing: waiting.get(e.imdbId),
        item: getItem(db, e.imdbId).unwrapOr(undefined),
        subs: subs.get(e.imdbId),
        ...scan.get(e.imdbId),
      }));
    });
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
  const scanned = { started: false };
  return {
    library,
    pushLibrary,
    routes: {
      "/api/search": {
        GET: guard("library:read", (req: Request) =>
          respond(lift(query(req, SearchQuery)).andThen((p) => search(p.q, p.kind))),
        ),
      },
      "/api/items/:imdb": {
        GET: guard("library:read", (req: BunRequest<"/api/items/:imdb">) =>
          respond(lift(imdbOf(req.params.imdb)).andThen(itemDetail)),
        ),
        DELETE: guard("library:write", (req: BunRequest<"/api/items/:imdb">) =>
          respond(lift(imdbOf(req.params.imdb)).andThen(item).andThen(pl.deleteTitle).andTee(publish)),
        ),
      },
      "/api/items/:imdb/files": {
        GET: guard("library:read", (req: BunRequest<"/api/items/:imdb/files">) =>
          respond(lift(imdbOf(req.params.imdb)).andThen(files.files)),
        ),
      },
      "/api/items/:imdb/episodes/:key": {
        DELETE: guard("library:write", (req: BunRequest<"/api/items/:imdb/episodes/:key">) =>
          respond(
            lift(imdbOf(req.params.imdb))
              .andThen(item)
              .andThen((i) =>
                /^S\d+E\d+$/.test(req.params.key)
                  ? pl.deleteEpisode(i, req.params.key)
                  : errAsync(invalid(`episode key like S01E02 expected, got ${req.params.key}`)),
              )
              .andTee(publish),
          ),
        ),
      },
      "/api/items/:imdb/seasons/:n": {
        DELETE: guard("library:write", (req: BunRequest<"/api/items/:imdb/seasons/:n">) =>
          respond(
            lift(imdbOf(req.params.imdb))
              .andThen(item)
              .andThen((i) =>
                /^\d{1,3}$/.test(req.params.n)
                  ? pl.deleteSeason(i, Number(req.params.n))
                  : errAsync(invalid(`season number expected, got ${req.params.n}`)),
              )
              .andTee(publish),
          ),
        ),
      },
      "/api/items/:imdb/play": {
        GET: guard("library:read", (req: BunRequest<"/api/items/:imdb/play">) =>
          respond(lift(imdbOf(req.params.imdb)).andThen(item).andThen(pl.locate)),
        ),
      },
      "/api/items/:imdb/candidates": {
        GET: guard("library:read", (req: BunRequest<"/api/items/:imdb/candidates">) =>
          respond(
            lift(imdbOf(req.params.imdb)).andThen((id) =>
              lift(query(req, CandidatesQuery)).andThen((p) => candidates(id, p)),
            ),
          ),
        ),
      },
      "/api/library": {
        GET: guard("library:read", () =>
          respond(
            library().andTee((rows) => {
              refresh(rows);
              if (!scanned.started) {
                scanned.started = true;
                void scan.run();
              }
            }),
          ),
        ),
      },
    },
  };
};
