import * as v from "valibot";
import { parse, type SubtitleHit, type SubtitleProvider, type SubtitleQuery } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, qs, request, statusOf } from "../http";
import { attemptAsync, errAsync, fail, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "opensubtitles";
const API = "api.opensubtitles.com";
const TOKEN_TTL = { hours: 12 };

// OpenSubtitles splits a few languages by region where we do not.
const TO_OS = new Map([
  ["pt", "pt-pt"],
  ["zh", "zh-cn"],
]);
const FROM_OS = new Map([...TO_OS].map(([a, b]) => [b, a]));

const Login = v.object({ token: v.string(), base_url: v.optional(v.string()) });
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
const User = v.object({ data: v.object({ remaining_downloads: v.number(), allowed_downloads: v.number() }) });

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

// Free accounts get ~20 downloads a day; a 406 means the rest wait for the
// next UTC midnight, when the quota resets.
const nextUtcMidnight = (now = Temporal.Now.instant()) =>
  now.toZonedDateTimeISO("UTC").startOfDay().add({ days: 1 }).toInstant();

export const opensubtitles = (cfg: { api_key: string; user: string; pass: string }): SubtitleProvider => {
  const headers = { "Api-Key": cfg.api_key, "Content-Type": "application/json" };
  const state: { session?: { token: string; host: string; at: Temporal.Instant }; pausedUntil?: Temporal.Instant } = {};

  const login = (): RA<{ token: string; host: string }> => {
    const s = state.session;
    if (s && Temporal.Instant.compare(Temporal.Now.instant(), s.at.add(TOKEN_TTL)) < 0) return okAsync(s);
    return request(SCOPE, `https://${API}/api/v1/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ username: cfg.user, password: cfg.pass }),
    })
      .andThen((res) => attemptAsync<unknown>(SCOPE, res.json()))
      .andThen(parse(SCOPE, Login))
      .map((l) => {
        const session = { token: l.token, host: l.base_url ?? API, at: Temporal.Now.instant() };
        state.session = session;
        return session;
      });
  };

  const download = (hit: SubtitleHit): RA<Uint8Array> => {
    if (state.pausedUntil && Temporal.Instant.compare(Temporal.Now.instant(), state.pausedUntil) < 0)
      return errAsync(fail(SCOPE, `daily quota exhausted until ${state.pausedUntil.toString()}`));
    return login()
      .andThen((s) =>
        request(SCOPE, `https://${s.host}/api/v1/download`, {
          method: "POST",
          headers: { ...headers, Authorization: `Bearer ${s.token}` },
          body: JSON.stringify({ file_id: Number(hit.id), sub_format: "srt" }),
        }).mapErr((f) => {
          if (statusOf(f) === 406) state.pausedUntil = nextUtcMidnight();
          if (statusOf(f) === 401) state.session = undefined;
          return f;
        }),
      )
      .andThen((res) => attemptAsync<unknown>(SCOPE, res.json()))
      .andThen(parse(SCOPE, Download))
      .andThen((d) => request(SCOPE, d.link))
      .andThen((res) => attemptAsync(SCOPE, res.bytes()));
  };

  return {
    name: SCOPE,
    search: (q) =>
      q.item.kind === "series" && (q.season === undefined || q.episode === undefined)
        ? errAsync(fail(SCOPE, `cannot search a series without season and episode (${q.originalName})`))
        : getJson(SCOPE, `https://${API}/api/v1/subtitles?${searchParams(q)}`, Search, { headers }).map((b) =>
            b.data.map((d) => toHit(d.attributes)).filter((h): h is SubtitleHit => h !== undefined),
          ),
    download,
    test: () =>
      toCheck(
        SCOPE,
        login().andThen((s) =>
          getJson(SCOPE, `https://${s.host}/api/v1/infos/user`, User, {
            headers: { ...headers, Authorization: `Bearer ${s.token}` },
          }),
        ),
        (u) => `${u.data.remaining_downloads}/${u.data.allowed_downloads} downloads left today`,
      ),
  };
};
