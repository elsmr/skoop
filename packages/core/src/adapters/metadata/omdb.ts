import * as v from "valibot";
import { err, fail, ok, settle } from "../../result";
import { type Episode, ImdbId, type Kind, type MediaItem, type Metadata, plainDate } from "../../types";
import { toCheck } from "../check";
import { getJson, qs } from "../http";
import { genres, LANGUAGES } from "../../vocabulary/parse";

const BASE = "https://www.omdbapi.com/";
const TYPE: Record<Kind, string> = { movie: "movie", show: "series" };
const KIND = new Map<string, Kind>([
  ["movie", "movie"],
  ["series", "show"],
]);

const Body = v.object({ Response: v.string(), Error: v.optional(v.string()) });
const Hit = v.object({ imdbID: ImdbId, Title: v.string(), Year: v.string(), Type: v.string() });
const Detail = v.object({
  ...Body.entries,
  ...v.partial(Hit).entries,
  Runtime: v.optional(v.string()),
  Genre: v.optional(v.string()),
  Language: v.optional(v.string()),
  Plot: v.optional(v.string()),
  Poster: v.optional(v.string()),
  imdbRating: v.optional(v.string()),
  Ratings: v.optional(v.array(v.object({ Source: v.string(), Value: v.string() }))),
  totalSeasons: v.optional(v.string()),
});
const SeasonBody = v.object({
  ...Body.entries,
  Episodes: v.optional(
    v.array(
      v.object({
        Episode: v.string(),
        Title: v.string(),
        Released: v.string(),
        imdbRating: v.optional(v.string()),
      }),
    ),
  ),
});
const SearchBody = v.object({ ...Body.entries, Search: v.optional(v.array(Hit)) });

const num = (s?: string) => {
  const m = s?.match(/\d+/)?.[0];
  return m ? Number(m) : undefined;
};

type ItemFields = Partial<v.InferOutput<typeof Hit>> & {
  Runtime?: string;
  Genre?: string;
  Language?: string;
  Plot?: string;
  Poster?: string;
  imdbRating?: string;
  Ratings?: { Source: string; Value: string }[];
};

const toItem = (d: ItemFields): MediaItem | undefined => {
  const kind = d.Type === undefined ? undefined : KIND.get(d.Type);
  if (!kind || !d.imdbID || !d.Title) return undefined;
  return {
    imdbId: d.imdbID,
    kind,
    title: d.Title,
    year: num(d.Year?.slice(0, 4)),
    runtimeMin: num(d.Runtime),
    overview: d.Plot && d.Plot !== "N/A" ? d.Plot : undefined,
    poster: d.Poster && d.Poster !== "N/A" ? d.Poster : undefined,
    ratings: ratings(d),
    genres: d.Genre && d.Genre !== "N/A" ? genres([d.Genre]) : undefined,
    language:
      d.Language && d.Language !== "N/A"
        ? LANGUAGES.get(d.Language.split(",")[0]?.trim().toLowerCase() ?? "")
        : undefined,
    ids: {},
  };
};

const ratings = (d: ItemFields): MediaItem["ratings"] => {
  const imdb = Number(d.imdbRating);
  const rt = Number(d.Ratings?.find((r) => r.Source === "Rotten Tomatoes")?.Value.replace("%", ""));
  const out = { ...(imdb > 0 ? { imdb } : {}), ...(rt > 0 ? { rottenTomatoes: rt } : {}) };
  return Object.keys(out).length ? out : undefined;
};

const present = <T>(xs: (T | undefined)[]) => xs.filter((x): x is T => x !== undefined);

export const omdb = (cfg: { api_key: string }): Metadata => {
  const get = <T extends v.InferOutput<typeof Body>>(
    schema: v.GenericSchema<unknown, T>,
    params: Record<string, string | number | undefined>,
  ) =>
    getJson("omdb", `${BASE}?${qs({ apikey: cfg.api_key, ...params })}`, schema).andThen((b) =>
      b.Response === "False" && b.Error !== "Movie not found!" && b.Error !== "Series or episode not found!"
        ? err(fail("omdb", b.Error ?? "error"))
        : ok(b),
    );

  const detail = (id: ImdbId) => get(Detail, { i: id, plot: "short" });

  const season = (id: ImdbId, n: number) =>
    get(SeasonBody, { i: id, Season: n }).map((b) =>
      (b.Episodes ?? [])
        .filter((e) => /^\d+$/.test(e.Episode))
        .map((e): Episode => ({
          season: n,
          episode: Number(e.Episode),
          title: e.Title,
          aired: plainDate(e.Released),
          rating: Number(e.imdbRating) > 0 ? Number(e.imdbRating) : undefined,
        })),
    );

  return {
    name: "omdb",
    kinds: ["movie", "show"],
    search: (query, kind) =>
      get(SearchBody, { s: query, type: kind ? TYPE[kind] : undefined }).map((b) =>
        present((b.Search ?? []).map(toItem)),
      ),
    get: (id) => detail(id).map((d) => (d.Response === "True" ? toItem(d) : undefined)),
    episodes: (id) =>
      detail(id).andThen((d) => {
        const total = num(d.totalSeasons) ?? 0;
        const seasons = Array.from({ length: total }, (_, i) => i + 1);
        return settle(seasons.map((n) => season(id, n))).map((all) => all.flat());
      }),
    test: () => toCheck("omdb", detail("tt0000001"), () => "key ok"),
  };
};
