import * as v from "valibot";
import type { ImdbId, Kind, MediaItem, Metadata } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, qs, request, statusOf } from "../http";
import { attemptAsync, errAsync, fail, okAsync, type RA } from "@skoop/std/result";

// Ratings only: MDBList aggregates IMDb, Rotten Tomatoes and the rest and
// keeps them fresh where OMDb has gone stale. Identity comes from the
// providers before it; this one fills the ratings gaps they leave.
const BASE = "https://api.mdblist.com";
// Its docs offer `any` as well, which it answers with a 400.
const TYPE: Record<Kind, string> = { movie: "movie", series: "show" };
const KIND = new Map<string, Kind>([
  ["movie", "movie"],
  ["show", "series"],
]);

// Its schema promises little, so a field of another shape reads as absent.
const lenient = <T extends v.GenericSchema>(schema: T) => v.fallback(v.nullish(schema), undefined);
const Num = v.union([v.number(), v.pipe(v.string(), v.nonEmpty(), v.transform(Number), v.finite())]);
const Media = v.object({
  title: lenient(v.string()),
  year: lenient(Num),
  type: lenient(v.string()),
  ratings: lenient(v.array(lenient(v.object({ source: v.string(), value: lenient(Num) })))),
  ids: lenient(v.object({ tmdb: lenient(Num) })),
});
type Media = v.InferOutput<typeof Media>;

const rating = (m: Media, source: string) => {
  const value = m.ratings?.find((r) => r?.source === source)?.value;
  return value && value > 0 ? value : undefined;
};

const toItem = (imdbId: ImdbId, m: Media): MediaItem | undefined => {
  const kind = m.type ? KIND.get(m.type) : undefined;
  if (!kind || !m.title) return undefined;
  const imdb = rating(m, "imdb");
  const rottenTomatoes = rating(m, "tomatoes");
  return {
    imdbId,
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

const KNOWN: ImdbId = "tt0111161";
const Refusal = v.object({ error: v.string() });

export const mdblist = (cfg: { api_key: string }): Metadata => {
  const url = (id: ImdbId, kind: Kind) => `${BASE}/imdb/${TYPE[kind]}/${id}/?${qs({ apikey: cfg.api_key })}`;
  // Asked once and whatever the status, since the body says why: a used-up day and a blocked account among them.
  const check = (): RA<unknown> =>
    request("mdblist", url(KNOWN, "movie"), { anyStatus: true, headers: { Accept: "application/json" } }).andThen(
      (res) =>
        attemptAsync<unknown>("mdblist", res.json())
          .mapErr(() => fail("mdblist", `HTTP ${res.status}, and the answer is not JSON`))
          .andThen((body) => {
            if (!res.ok) {
              const why = v.is(Refusal, body) ? body.error : "no reason given";
              const refused = fail("mdblist", `HTTP ${res.status}: ${why}`);
              return errAsync(res.status === 401 ? { ...refused, code: "key_refused" } : refused);
            }
            const media = v.safeParse(Media, body);
            if (media.success && toItem(KNOWN, media.output)) return okAsync(body);
            const fields = typeof body === "object" && body !== null ? Object.keys(body).join(", ") : typeof body;
            return errAsync(fail("mdblist", `the answer has no title or type in it, only: ${fields}`));
          }),
    );
  return {
    name: "mdblist",
    kinds: ["movie", "series"],
    search: () => okAsync([]),
    // Only as the kind asked for: a second try as the other one would count against the key's daily limit.
    get: (id, kind) =>
      getJson("mdblist", url(id, kind), Media)
        .map((m) => toItem(id, m))
        .orElse((f) => (statusOf(f) === 404 ? okAsync(undefined) : errAsync(f))),
    episodes: () => okAsync([]),
    test: () => toCheck("mdblist", check(), () => "key ok"),
  };
};
