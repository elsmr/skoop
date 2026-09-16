import * as v from "valibot";
import { errAsync, okAsync } from "../../result";
import { type Episode, type ImdbId, isImdbId, type MediaItem, type Metadata, plainDate } from "../../types";
import { toCheck } from "../check";
import { getJson, qs, statusOf } from "../http";
import { genres, LANGUAGES } from "../../vocabulary/parse";

const BASE = "https://api.tvmaze.com";

const Show = v.object({
  id: v.number(),
  name: v.string(),
  premiered: v.nullish(v.string()),
  status: v.nullish(v.string()),
  runtime: v.nullish(v.number()),
  averageRuntime: v.nullish(v.number()),
  summary: v.nullish(v.string()),
  genres: v.optional(v.array(v.string())),
  language: v.nullish(v.string()),
  image: v.nullish(v.object({ medium: v.nullish(v.string()), original: v.nullish(v.string()) })),
  externals: v.object({ imdb: v.nullish(v.string()), thetvdb: v.nullish(v.number()) }),
});
type Show = v.InferOutput<typeof Show>;

const Ep = v.object({
  season: v.number(),
  number: v.nullable(v.number()),
  name: v.optional(v.string()),
  airdate: v.optional(v.string()),
  runtime: v.nullish(v.number()),
  image: v.nullish(v.object({ medium: v.nullish(v.string()) })),
  rating: v.nullish(v.object({ average: v.nullish(v.number()) })),
  summary: v.nullish(v.string()),
});
type Ep = v.InferOutput<typeof Ep>;

const text = (html: string | null | undefined) => html?.replace(/<[^>]+>/g, "") || undefined;

const toItem = (s: Show): MediaItem | undefined => {
  const imdb = s.externals.imdb;
  if (!imdb || !isImdbId(imdb)) return undefined;
  return {
    imdbId: imdb,
    kind: "show",
    title: s.name,
    year: s.premiered ? Number(s.premiered.slice(0, 4)) : undefined,
    runtimeMin: s.runtime ?? s.averageRuntime ?? undefined,
    overview: text(s.summary),
    poster: s.image?.medium ?? s.image?.original ?? undefined,
    genres: genres(s.genres ?? []),
    language: s.language ? LANGUAGES.get(s.language.toLowerCase()) : undefined,
    status:
      s.status === "Ended"
        ? "ended"
        : s.status === "Running" || s.status === "To Be Determined"
          ? "continuing"
          : undefined,
    ids: { tvmaze: s.id, tvdb: s.externals.thetvdb ?? undefined },
  };
};

const present = <T>(xs: (T | undefined)[]) => xs.filter((x): x is T => x !== undefined);

const numbered = (e: Ep): e is Ep & { number: number } => e.number !== null && e.season > 0;

// /lookup/shows?imdb= answers with a 301 to /shows/:id, which fetch follows.
const byImdb = (id: ImdbId) => getJson("tvmaze", `${BASE}/lookup/shows?${qs({ imdb: id })}`, Show);

export const tvmaze: Metadata = {
  name: "tvmaze",
  kinds: ["show"],
  search: (query, kind) =>
    kind === "movie"
      ? okAsync([])
      : getJson("tvmaze", `${BASE}/search/shows?${qs({ q: query })}`, v.array(v.object({ show: Show }))).map((rows) =>
          present(rows.map((r) => toItem(r.show))),
        ),
  get: (id) =>
    byImdb(id)
      .map(toItem)
      .orElse((f) => (statusOf(f) === 404 ? okAsync(undefined) : errAsync(f))),
  episodes: (id) =>
    byImdb(id)
      .andThen((s) => getJson("tvmaze", `${BASE}/shows/${s.id}/episodes`, v.array(Ep)))
      .map((eps) =>
        eps.filter(numbered).map((e): Episode => ({
          season: e.season,
          episode: e.number,
          title: e.name,
          aired: plainDate(e.airdate),
          runtimeMin: e.runtime ?? undefined,
          still: e.image?.medium ?? undefined,
          rating: e.rating?.average ?? undefined,
          overview: text(e.summary),
        })),
      ),
  test: () => toCheck("tvmaze", getJson("tvmaze", `${BASE}/shows/1`, v.unknown()), () => "reachable"),
};
