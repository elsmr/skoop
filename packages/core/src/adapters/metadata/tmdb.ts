import * as v from "valibot";
import {
  type Episode,
  type ImdbId,
  isImdbId,
  type Kind,
  type MediaItem,
  type Metadata,
  plainDate,
} from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, qs } from "../http";
import { genres } from "../../vocabulary/parse";
import { okAsync, present, settle } from "@skoop/std/result";

const BASE = "https://api.themoviedb.org/3";
const PATH: Record<Kind, string> = { movie: "movie", series: "tv" };

const Hit = v.object({
  id: v.number(),
  media_type: v.optional(v.string()),
  title: v.optional(v.string()),
  name: v.optional(v.string()),
  release_date: v.optional(v.string()),
  first_air_date: v.optional(v.string()),
  overview: v.optional(v.string()),
  poster_path: v.nullish(v.string()),
  backdrop_path: v.nullish(v.string()),
  vote_average: v.optional(v.number()),
});
type Hit = v.InferOutput<typeof Hit>;

const Detail = v.object({
  ...Hit.entries,
  runtime: v.optional(v.number()),
  tagline: v.nullish(v.string()),
  episode_run_time: v.optional(v.array(v.number())),
  external_ids: v.optional(v.object({ imdb_id: v.nullish(v.string()), tvdb_id: v.nullish(v.number()) })),
  imdb_id: v.nullish(v.string()),
  seasons: v.optional(v.array(v.object({ season_number: v.number() }))),
  status: v.optional(v.string()),
  genres: v.optional(v.array(v.object({ name: v.string() }))),
  original_language: v.optional(v.string()),
  credits: v.optional(
    v.object({
      cast: v.array(v.object({ name: v.string() })),
      crew: v.optional(v.array(v.object({ name: v.string(), job: v.optional(v.string()) }))),
    }),
  ),
  images: v.optional(
    v.object({ backdrops: v.array(v.object({ file_path: v.string(), iso_639_1: v.nullish(v.string()) })) }),
  ),
  release_dates: v.optional(
    v.object({
      results: v.array(v.object({ release_dates: v.array(v.object({ type: v.number(), release_date: v.string() })) })),
    }),
  ),
});
type Detail = v.InferOutput<typeof Detail>;

const SeasonEp = v.object({
  season_number: v.number(),
  episode_number: v.number(),
  name: v.optional(v.string()),
  air_date: v.optional(v.string()),
  runtime: v.nullish(v.number()),
  still_path: v.nullish(v.string()),
  vote_average: v.optional(v.number()),
  overview: v.optional(v.string()),
});
type SeasonEp = v.InferOutput<typeof SeasonEp>;

const Found = v.object({ movie_results: v.array(Hit), tv_results: v.array(Hit) });
const Season = v.object({ episodes: v.array(SeasonEp) });
const Results = v.object({ results: v.array(Hit) });

type Located = { kind: Kind; id: number };

// v4 read tokens are JWTs and go in the Authorization header; v3 keys are hex
// and go in the query string.
const auth = (key: string): { headers: Record<string, string>; query: Record<string, string> } =>
  key.startsWith("ey")
    ? { headers: { Authorization: `Bearer ${key}` }, query: {} }
    : { headers: {}, query: { api_key: key } };

const kindOf = (h: Hit, fallback: Kind): Kind =>
  h.media_type === "tv" || h.first_air_date ? "series" : h.media_type === "movie" ? "movie" : fallback;

// Earliest date of the given release types across all countries. TMDB types:
// 1 premiere, 2 limited theatrical, 3 theatrical, 4 digital, 5 physical, 6 TV.
const earliest = (d: Detail, types: number[]) =>
  (d.release_dates?.results ?? [])
    .flatMap((r) => r.release_dates)
    .filter((r) => types.includes(r.type))
    .flatMap((r) => plainDate(r.release_date.slice(0, 10)) ?? [])
    .toSorted(Temporal.PlainDate.compare)[0];

const released = (d: Detail): MediaItem["released"] =>
  d.release_dates
    ? {
        theatrical: earliest(d, [2, 3]) ?? plainDate(d.release_date),
        digital: earliest(d, [4]),
        physical: earliest(d, [5]),
      }
    : undefined;

const status = (d: Detail): MediaItem["status"] =>
  d.status === undefined
    ? undefined
    : d.status === "Ended" || d.status === "Canceled"
      ? "ended"
      : d.status === "Returning Series" || d.status === "In Production" || d.status === "Planned"
        ? "continuing"
        : undefined;

// TMDB tags a backdrop with a language only when the title is lettered into
// it; the textless ones are `null`. Sorted by votes, so the first is the best.
const titled = (d: Detail) => d.images?.backdrops.find((b) => b.iso_639_1 === "en")?.file_path;

const toItem = (kind: Kind, d: Detail): MediaItem | undefined => {
  const imdb = d.external_ids?.imdb_id ?? d.imdb_id;
  if (!imdb || !isImdbId(imdb)) return undefined;
  const date = d.release_date ?? d.first_air_date;
  const lettered = titled(d);
  return {
    ...(kind === "series" ? { status: status(d) } : { released: released(d) }),
    imdbId: imdb,
    kind,
    title: d.title ?? d.name ?? "",
    year: date ? Number(date.slice(0, 4)) : undefined,
    runtimeMin: d.runtime ?? d.episode_run_time?.[0],
    overview: d.overview,
    tagline: d.tagline || undefined,
    poster: d.poster_path ? `https://image.tmdb.org/t/p/w500${d.poster_path}` : undefined,
    // `original` is the only size at or above 1920; images.ts scales it down.
    backdrop: d.backdrop_path ? `https://image.tmdb.org/t/p/original${d.backdrop_path}` : undefined,
    thumb: lettered ? `https://image.tmdb.org/t/p/w1280${lettered}` : undefined,
    ratings: d.vote_average ? { tmdb: Math.round(d.vote_average * 10) / 10 } : undefined,
    genres: genres((d.genres ?? []).map((g) => g.name)),
    language: d.original_language,
    cast: d.credits?.cast.slice(0, 8).map((c) => c.name),
    // A series' crew is whoever worked on its latest season, not who made the show.
    directors: kind === "movie" ? d.credits?.crew?.filter((c) => c.job === "Director").map((c) => c.name) : undefined,
    ids: { tmdb: d.id, tvdb: d.external_ids?.tvdb_id ?? undefined },
  };
};

const toEpisode = (e: SeasonEp): Episode => ({
  season: e.season_number,
  episode: e.episode_number,
  title: e.name,
  aired: plainDate(e.air_date),
  runtimeMin: e.runtime ?? undefined,
  // w300 is the largest still size short of the original; the image cache scales it down.
  still: e.still_path ? `https://image.tmdb.org/t/p/original${e.still_path}` : undefined,
  rating: e.vote_average ? Math.round(e.vote_average * 10) / 10 : undefined,
  overview: e.overview || undefined,
});

export const tmdb = (cfg: { api_key: string }): Metadata => {
  const a = auth(cfg.api_key);
  const get = <T>(
    path: string,
    schema: v.GenericSchema<unknown, T>,
    params: Record<string, string | number | undefined> = {},
  ) => getJson("tmdb", `${BASE}/${path}?${qs({ ...a.query, ...params })}`, schema, { headers: a.headers });

  const detail = (kind: Kind, id: number) =>
    get(`${PATH[kind]}/${id}`, Detail, {
      append_to_response:
        kind === "movie" ? "external_ids,release_dates,credits,images" : "external_ids,credits,images",
      include_image_language: "en,null",
    });

  // Search hits lack IMDb ids; each candidate costs one detail call.
  const resolve = (hits: Hit[], fallback: Kind) =>
    settle(
      hits.slice(0, 5).map((h) => detail(kindOf(h, fallback), h.id).map((d) => toItem(kindOf(h, fallback), d))),
    ).map(present);

  const locate = (id: ImdbId) =>
    get(`find/${id}`, Found, { external_source: "imdb_id" }).map((r): Located | undefined => {
      const movie = r.movie_results[0];
      const tv = r.tv_results[0];
      return movie ? { kind: "movie", id: movie.id } : tv ? { kind: "series", id: tv.id } : undefined;
    });

  const seasons = (d: Detail) =>
    settle(
      (d.seasons ?? [])
        .map((s) => s.season_number)
        .filter((n) => n > 0)
        .map((n) => get(`tv/${d.id}/season/${n}`, Season)),
    ).map((all) => all.flatMap((s) => s.episodes.map(toEpisode)));

  return {
    name: "tmdb",
    kinds: ["movie", "series"],
    search: (query, kind) =>
      get(kind ? `search/${PATH[kind]}` : "search/multi", Results, { query, include_adult: "false" }).andThen((r) =>
        resolve(
          r.results.filter((h) => h.media_type !== "person"),
          kind ?? "movie",
        ),
      ),
    get: (id) =>
      locate(id).andThen((loc) =>
        loc ? detail(loc.kind, loc.id).map((d) => toItem(loc.kind, d)) : okAsync(undefined),
      ),
    episodes: (id) =>
      locate(id).andThen((loc) =>
        loc?.kind === "series" ? detail("series", loc.id).andThen(seasons) : okAsync<Episode[]>([]),
      ),
    test: () => toCheck("tmdb", get("configuration", v.unknown()), () => "key ok"),
  };
};
