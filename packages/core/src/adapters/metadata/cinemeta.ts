import * as v from "valibot";
import { okAsync } from "../../result";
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

const Meta = v.object({
  imdb_id: ImdbId,
  type: v.string(),
  name: v.string(),
  year: v.optional(v.string()),
  releaseInfo: v.optional(v.string()),
  runtime: v.optional(v.string()),
  description: v.optional(v.string()),
  poster: v.optional(v.string()),
  status: v.optional(v.string()),
  released: v.optional(v.string()),
  imdbRating: v.optional(v.string()),
  genres: v.optional(v.array(v.string())),
  genre: v.optional(v.array(v.string())),
  moviedb_id: v.optional(v.number()),
  tvdb_id: v.optional(v.number()),
  videos: v.optional(
    v.array(
      v.object({
        season: v.number(),
        episode: v.number(),
        name: v.optional(v.string()),
        released: v.optional(v.string()),
        thumbnail: v.optional(v.string()),
        overview: v.optional(v.string()),
      }),
    ),
  ),
});
type Meta = v.InferOutput<typeof Meta>;

// Catalog entries without an IMDb id (or otherwise malformed) are dropped,
// not fatal: one odd row must not empty the whole search.
const Catalog = v.object({ metas: v.array(v.unknown()) });
const MetaBody = v.object({ meta: v.nullish(Meta) });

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
  overview: m.description,
  poster: m.poster,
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

const meta = (kind: Kind, id: ImdbId) => getJson("cinemeta", `${BASE}/meta/${TYPE[kind]}/${id}.json`, MetaBody);

export const cinemeta: Metadata = {
  name: "cinemeta",
  kinds: ["movie", "show"],
  search: (query, kind) =>
    kind
      ? search(query, kind)
      : search(query, "movie").andThen((movies) => search(query, "show").map((shows) => [...movies, ...shows])),
  get: (id) =>
    meta("movie", id)
      .andThen((b) => (b.meta ? okAsync(b) : meta("show", id)))
      .map((b) => (b.meta ? toItem(b.meta) : undefined)),
  episodes: (id) =>
    meta("show", id).map((b) =>
      (b.meta?.videos ?? [])
        .filter((vid) => vid.season > 0)
        .map((vid): Episode => ({
          season: vid.season,
          episode: vid.episode,
          title: vid.name,
          aired: plainDate(vid.released?.slice(0, 10)),
          still: vid.thumbnail,
          overview: vid.overview || undefined,
        })),
    ),
  test: () => toCheck("cinemeta", meta("movie", "tt0000001"), () => "reachable"),
};
