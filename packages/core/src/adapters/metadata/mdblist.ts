import * as v from "valibot";
import { ImdbId, type Kind, type MediaItem, type Metadata } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, qs, statusOf } from "../http";
import { errAsync, okAsync } from "@skoop/std/result";

// Ratings only: MDBList aggregates IMDb, Rotten Tomatoes and the rest and
// keeps them fresh where OMDb has gone stale. Identity comes from the
// providers before it; this one fills the ratings gaps they leave.
const BASE = "https://api.mdblist.com";
const KIND = new Map<string, Kind>([
  ["movie", "movie"],
  ["show", "series"],
]);

const Rating = v.object({ source: v.string(), value: v.nullish(v.number()) });
const Media = v.object({
  imdb_id: v.nullish(ImdbId),
  title: v.nullish(v.string()),
  year: v.nullish(v.number()),
  type: v.nullish(v.string()),
  ratings: v.optional(v.array(Rating), []),
  ids: v.nullish(v.object({ tmdb: v.nullish(v.number()) })),
});
type Media = v.InferOutput<typeof Media>;

const rating = (m: Media, source: string) => {
  const value = m.ratings.find((r) => r.source === source)?.value;
  return value && value > 0 ? value : undefined;
};

export const toItem = (m: Media): MediaItem | undefined => {
  const kind = m.type ? KIND.get(m.type) : undefined;
  if (!kind || !m.imdb_id || !m.title) return undefined;
  const imdb = rating(m, "imdb");
  const rottenTomatoes = rating(m, "tomatoes");
  return {
    imdbId: m.imdb_id,
    kind,
    title: m.title,
    year: m.year ?? undefined,
    ratings:
      imdb !== undefined || rottenTomatoes !== undefined
        ? { ...(imdb !== undefined ? { imdb } : {}), ...(rottenTomatoes !== undefined ? { rottenTomatoes } : {}) }
        : undefined,
    ids: m.ids?.tmdb ? { tmdb: m.ids.tmdb } : {},
  };
};

export const mdblist = (cfg: { api_key: string }): Metadata => {
  // `any` answers whatever the id is and names the kind; a typed lookup would
  // 404 for a show asked for as a movie.
  const get = (id: ImdbId) => getJson("mdblist", `${BASE}/imdb/any/${id}/?${qs({ apikey: cfg.api_key })}`, Media);
  return {
    name: "mdblist",
    kinds: ["movie", "series"],
    search: () => okAsync([]),
    get: (id) =>
      get(id)
        .map(toItem)
        .orElse((f) => (statusOf(f) === 404 ? okAsync(undefined) : errAsync(f))),
    episodes: () => okAsync([]),
    test: () => toCheck("mdblist", get("tt0111161"), () => "key ok"),
  };
};
