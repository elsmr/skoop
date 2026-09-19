import * as v from "valibot";
import { okAsync, parse, type RA } from "../../result";
import { type Episode, ImdbId, type Kind, type MediaItem, type Metadata, plainDate } from "../../types";
import { toCheck } from "../check";
import { getJson } from "../http";
import { genres } from "../../vocabulary/parse";

const BASE = "https://v3-cinemeta.strem.io";
const TYPE: Record<Kind, string> = { movie: "movie", show: "series" };
const KIND = new Map<string, Kind>([
  ["movie", "movie"],
  ["series", "show"],
]);

// Cinemeta sends null, not absence, for anything it does not know.
const str = v.nullish(v.string());
const num = v.nullish(v.number());
const Meta = v.object({
  imdb_id: ImdbId,
  type: v.string(),
  name: v.string(),
  year: str,
  releaseInfo: str,
  runtime: str,
  description: str,
  poster: str,
  status: str,
  released: str,
  imdbRating: str,
  genres: v.nullish(v.array(v.string())),
  genre: v.nullish(v.array(v.string())),
  moviedb_id: num,
  tvdb_id: num,
  videos: v.nullish(
    v.array(
      v.object({
        season: v.number(),
        episode: v.number(),
        name: str,
        released: str,
        thumbnail: str,
        overview: str,
      }),
    ),
  ),
});
type Meta = v.InferOutput<typeof Meta>;

// Catalog entries without an IMDb id (or otherwise malformed) are dropped,
// not fatal: one odd row must not empty the whole search.
const Catalog = v.object({ metas: v.array(v.unknown()) });
// Asked for a title under the wrong type, Cinemeta answers with a stub of it
// (name and rating, no imdb_id) rather than null; here that is "not found".
const MetaBody = v.object({ meta: v.nullish(v.looseObject({ imdb_id: v.optional(v.unknown()) })) });

const year = (m: Meta) => {
  const y = (m.year ?? m.releaseInfo)?.match(/\d{4}/)?.[0];
  return y ? Number(y) : undefined;
};

const runtime = (m: Meta) => {
  const r = m.runtime?.match(/\d+/)?.[0];
  return r ? Number(r) : undefined;
};

const toItem = (m: Meta): MediaItem => ({
  imdbId: m.imdb_id,
  kind: KIND.get(m.type) ?? "movie",
  title: m.name,
  year: year(m),
  runtimeMin: runtime(m),
  overview: m.description ?? undefined,
  poster: m.poster ?? undefined,
  ratings: Number(m.imdbRating) > 0 ? { imdb: Number(m.imdbRating) } : undefined,
  genres: genres(m.genres ?? m.genre ?? []),
  status: m.status === "Ended" ? "ended" : m.status === "Continuing" ? "continuing" : undefined,
  released: m.type === "movie" && m.released ? { theatrical: plainDate(m.released.slice(0, 10)) } : undefined,
  ids: { tmdb: m.moviedb_id ?? undefined, tvdb: m.tvdb_id ?? undefined },
});

const search = (query: string, kind: Kind) =>
  getJson("cinemeta", `${BASE}/catalog/${TYPE[kind]}/top/search=${encodeURIComponent(query)}.json`, Catalog).map((b) =>
    b.metas.flatMap((raw) => {
      const r = v.safeParse(Meta, raw);
      return r.success ? [toItem(r.output)] : [];
    }),
  );

const meta = (kind: Kind, id: ImdbId): RA<Meta | undefined> =>
  getJson("cinemeta", `${BASE}/meta/${TYPE[kind]}/${id}.json`, MetaBody).andThen((b) =>
    b.meta?.imdb_id === undefined ? okAsync(undefined) : parse("cinemeta", Meta)(b.meta),
  );

export const cinemeta: Metadata = {
  name: "cinemeta",
  kinds: ["movie", "show"],
  search: (query, kind) =>
    kind
      ? search(query, kind)
      : search(query, "movie").andThen((movies) => search(query, "show").map((shows) => [...movies, ...shows])),
  get: (id) =>
    meta("movie", id)
      .andThen((m) => (m ? okAsync(m) : meta("show", id)))
      .map((m) => m && toItem(m)),
  episodes: (id) =>
    meta("show", id).map((m) =>
      (m?.videos ?? [])
        .filter((vid) => vid.season > 0)
        .map((vid): Episode => ({
          season: vid.season,
          episode: vid.episode,
          title: vid.name ?? undefined,
          aired: plainDate(vid.released?.slice(0, 10)),
          still: vid.thumbnail ?? undefined,
          overview: vid.overview || undefined,
        })),
    ),
  test: () => toCheck("cinemeta", meta("movie", "tt0000001"), () => "reachable"),
};
