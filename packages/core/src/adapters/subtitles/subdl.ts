import { inflateRawSync } from "node:zlib";
import * as v from "valibot";
import type { SubtitleHit, SubtitleProvider, SubtitleQuery } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, qs, request } from "../http";
import { attempt, attemptAsync, err, fail, ok, type R } from "@skoop/std/result";

const SCOPE = "subdl";
const API = "https://api.subdl.com/api/v1/subtitles";
const DL = "https://dl.subdl.com";

// SubDL codes are upper-case ISO 639-1 except for its regional variants.
const TO_SUBDL = new Map([["pt-br", "BR_PT"]]);
const FROM_SUBDL = new Map([...TO_SUBDL].map(([a, b]) => [b, a]));
const toSubdl = (l: string) => TO_SUBDL.get(l) ?? l.toUpperCase();
const fromSubdl = (l: string) => FROM_SUBDL.get(l.toUpperCase()) ?? l.toLowerCase();

const Item = v.object({
  name: v.optional(v.string()),
  url: v.string(),
  language: v.string(),
  hi: v.optional(v.boolean()),
  comment: v.optional(v.nullable(v.string())),
  releases: v.optional(v.array(v.string())),
  release_name: v.optional(v.string()),
  full_season: v.optional(v.nullable(v.boolean())),
  episode_from: v.optional(v.nullable(v.number())),
  episode_end: v.optional(v.nullable(v.number())),
  unpack_files: v.optional(v.array(v.object({ episode: v.optional(v.nullable(v.number())), url: v.string() }))),
});
const Body = v.object({
  status: v.optional(v.boolean()),
  error: v.optional(v.string()),
  subtitles: v.optional(v.array(Item), []),
});

// A pack is only useful when the API hands out the one episode file directly;
// its whole-season zip is not worth pulling for one subtitle.
export const toHit = (item: v.InferOutput<typeof Item>, episode: number | undefined): SubtitleHit | undefined => {
  const files = item.unpack_files ?? [];
  // A season pack may say so only through full_season: episode_from null and
  // episode_end 0 read as the same episode.
  const range = item.full_season === true || (item.episode_from ?? 0) !== (item.episode_end ?? 0);
  const direct = files.find((f) => f.episode === episode) ?? (files.length === 1 && !range ? files[0] : undefined);
  const url = direct?.url ?? (range ? undefined : item.url);
  if (!url) return undefined;
  const text = `${item.name ?? ""} ${item.comment ?? ""}`;
  return {
    provider: SCOPE,
    id: url,
    language: fromSubdl(item.language),
    release: item.releases?.[0] ?? item.release_name ?? item.name ?? "",
    hearingImpaired: (item.hi ?? false) || /(^|[^a-z])(hi|sdh)([^a-z]|$)|hearing[ ._-]?impaired/i.test(text),
    forced: /\bforced\b/i.test(text),
    hashMatch: false,
    machineTranslated: /machine[ ._-]?translat|ai[ ._-]?translat/i.test(text),
  };
};

export const searchParams = (apiKey: string, q: SubtitleQuery) => {
  const tv = q.item.kind === "series";
  return qs({
    api_key: apiKey,
    imdb_id: q.item.imdbId,
    languages: q.languages.map(toSubdl).join(","),
    type: tv ? "tv" : "movie",
    season_number: tv ? q.season : undefined,
    episode_number: tv ? q.episode : undefined,
    releases: 1,
    comment: 1,
    subs_per_page: 30,
    unpack: 1,
  });
};

const u16 = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, i: number) => u16(b, i) + u16(b, i + 2) * 65536;
const SUBTITLE_FILE = /\.(srt|ass|ssa|sub|vtt)$/i;

// Enough of PKZIP to read a small archive of text files: walk the central
// directory, inflate stored or deflated members. Anything else is skipped.
export const unzip = (bytes: Uint8Array): R<{ name: string; data: Uint8Array }[]> => {
  const eocd = Array.from({ length: Math.max(0, bytes.length - 21) }, (_, i) => bytes.length - 22 - i).find(
    (i) => u32(bytes, i) === 0x06054b50,
  );
  if (eocd === undefined) return err(fail(SCOPE, "not a zip archive"));
  const count = u16(bytes, eocd + 10);
  const entries = Array.from({ length: count }).reduce<{ at: number; out: { name: string; data: Uint8Array }[] }>(
    ({ at, out }) => {
      if (u32(bytes, at) !== 0x02014b50) return { at, out };
      const method = u16(bytes, at + 10);
      const size = u32(bytes, at + 20);
      const nameLen = u16(bytes, at + 28);
      const next = at + 46 + nameLen + u16(bytes, at + 30) + u16(bytes, at + 32);
      const local = u32(bytes, at + 42);
      const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
      const raw = bytes.subarray(start, start + size);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
      const data =
        method === 0
          ? ok(raw)
          : method === 8
            ? attempt(SCOPE, () => new Uint8Array(inflateRawSync(raw)))
            : err(fail(SCOPE, `unsupported zip method ${method}`));
      return {
        at: next,
        out: data.match(
          (d) => [...out, { name, data: d }],
          () => out,
        ),
      };
    },
    { at: u32(bytes, eocd + 16), out: [] },
  );
  return ok(entries.out);
};

export const subdl = (cfg: { api_key: string }): SubtitleProvider => {
  const search = (q: SubtitleQuery) =>
    getJson(SCOPE, `${API}?${searchParams(cfg.api_key, q)}`, Body).andThen((b) =>
      b.status === false && b.error && !/can't find|not found/i.test(b.error)
        ? err(fail(SCOPE, b.error))
        : ok(b.subtitles.map((i) => toHit(i, q.episode)).filter((h): h is SubtitleHit => h !== undefined)),
    );
  return {
    name: SCOPE,
    search,
    download: (hit) =>
      request(SCOPE, `${DL}${hit.id}`)
        .andThen((res) => attemptAsync(SCOPE, res.bytes()))
        .andThen((bytes) => {
          // Unpacked episode links (/subtitle/<id>/<id>) serve the file itself
          // under a URL with no extension, so the bytes decide, not the URL.
          const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
          if (!zipped) return ok(bytes);
          return unzip(bytes).andThen((files) => {
            const sub = files.find((f) => SUBTITLE_FILE.test(f.name)) ?? files[0];
            return sub ? ok(sub.data) : err(fail(SCOPE, "empty archive"));
          });
        }),
    test: () =>
      toCheck(
        SCOPE,
        getJson(
          SCOPE,
          `${API}?${qs({ api_key: cfg.api_key, imdb_id: "tt0111161", type: "movie", languages: "EN" })}`,
          Body,
        ).andThen((b) => (b.status === false ? err(fail(SCOPE, b.error ?? "rejected")) : ok(b))),
        () => "key ok",
      ),
  };
};
