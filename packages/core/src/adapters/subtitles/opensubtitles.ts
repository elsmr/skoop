import * as v from "valibot";
import { parse, type SubtitleHit, type SubtitleProvider, type SubtitleQuery } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, type HttpInit, qs, request, statusOf } from "../http";
import { attemptAsync, errAsync, fail, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "opensubtitles";
const API = "api.opensubtitles.com";

// OpenSubtitles splits a few languages by region where we do not.
const TO_OS = new Map([
  ["pt", "pt-pt"],
  ["zh", "zh-cn"],
]);
const FROM_OS = new Map([...TO_OS].map(([a, b]) => [b, a]));

const Search = v.object({
  data: v.array(
    v.object({
      attributes: v.object({
        language: v.nullable(v.string()),
        release: v.optional(v.string()),
        hearing_impaired: v.optional(v.boolean()),
        foreign_parts_only: v.optional(v.boolean()),
        ai_translated: v.optional(v.boolean()),
        machine_translated: v.optional(v.boolean()),
        moviehash_match: v.optional(v.boolean()),
        files: v.array(v.object({ file_id: v.number() })),
      }),
    }),
  ),
});
const Download = v.object({ link: v.string() });

// "tt0123456" → 123456: the API wants the bare number.
const numericImdb = (id: string) => Number(id.slice(2));

export const toHit = (a: v.InferOutput<typeof Search>["data"][number]["attributes"]): SubtitleHit | undefined => {
  const file = a.files[0];
  if (!file || a.language === null) return undefined;
  const code = a.language.toLowerCase();
  return {
    provider: SCOPE,
    id: String(file.file_id),
    language: FROM_OS.get(code) ?? code,
    release: a.release ?? "",
    hearingImpaired: a.hearing_impaired ?? false,
    forced: (a.foreign_parts_only ?? false) && !(a.hearing_impaired ?? false),
    hashMatch: a.moviehash_match ?? false,
    machineTranslated: (a.ai_translated ?? false) || (a.machine_translated ?? false),
  };
};

export const searchParams = (q: SubtitleQuery) => {
  const imdb = numericImdb(q.item.imdbId);
  const episode = q.item.kind === "series";
  return qs({
    ai_translated: "exclude",
    episode_number: episode ? q.episode : undefined,
    imdb_id: episode ? undefined : imdb,
    languages: q.languages.map((l) => TO_OS.get(l) ?? l).join(","),
    moviehash: q.hash,
    parent_imdb_id: episode ? imdb : undefined,
    season_number: episode ? q.season : undefined,
  });
};

// A free key gets 5 downloads per IP address a day; a 406 means the rest wait for the
// next UTC midnight, when the quota resets.
const nextUtcMidnight = (now = Temporal.Now.instant()) =>
  now.toZonedDateTimeISO("UTC").startOfDay().add({ days: 1 }).toInstant();

export const opensubtitles = (apiKey: string): SubtitleProvider => {
  const headers = { "Api-Key": apiKey, "Content-Type": "application/json" };
  const state: { pausedUntil?: Temporal.Instant } = {};
  const link = (fileId: number, init: HttpInit = {}) =>
    request(SCOPE, `https://${API}/api/v1/download`, {
      ...init,
      method: "POST",
      headers,
      body: JSON.stringify({ file_id: fileId, sub_format: "srt" }),
    });

  const download = (hit: SubtitleHit): RA<Uint8Array> => {
    if (state.pausedUntil && Temporal.Instant.compare(Temporal.Now.instant(), state.pausedUntil) < 0)
      return errAsync(fail(SCOPE, `daily quota exhausted until ${state.pausedUntil.toString()}`));
    return link(Number(hit.id))
      .mapErr((f) => {
        if (statusOf(f) === 406) state.pausedUntil = nextUtcMidnight();
        return f;
      })
      .andThen((res) => attemptAsync<unknown>(SCOPE, res.json()))
      .andThen(parse(SCOPE, Download))
      .andThen((d) => request(SCOPE, d.link))
      .andThen((res) => attemptAsync(SCOPE, res.bytes()));
  };

  // Searching works with any key, so a download is asked for, of no file, which costs none of the quota.
  // A wrong key is refused before the file is looked at; any other complaint is about the file.
  const check = (): RA<string> =>
    link(0, { anyStatus: true }).andThen(({ status }) =>
      status === 401 || status === 403
        ? errAsync({ ...fail(SCOPE, `HTTP ${status} from ${API}`), code: "key_refused" })
        : status === 429 || status >= 502
          ? errAsync(fail(SCOPE, `HTTP ${status} from ${API}`))
          : okAsync(status === 406 ? "key ok, no downloads left today" : "key ok"),
    );

  return {
    name: SCOPE,
    search: (q) =>
      q.item.kind === "series" && (q.season === undefined || q.episode === undefined)
        ? errAsync(fail(SCOPE, `cannot search a series without season and episode (${q.originalName})`))
        : getJson(SCOPE, `https://${API}/api/v1/subtitles?${searchParams(q)}`, Search, { headers }).map((b) =>
            b.data.map((d) => toHit(d.attributes)).filter((h): h is SubtitleHit => h !== undefined),
          ),
    download,
    test: () => toCheck(SCOPE, check(), (detail) => detail),
  };
};
