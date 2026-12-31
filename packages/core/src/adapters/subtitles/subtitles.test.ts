import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import type { SubtitleQuery } from "@skoop/contract";
import * as v from "valibot";
import { ProvidersSchema, subtitleProviders } from ".";
import { opensubtitles, searchParams as osParams, toHit as osHit } from "./opensubtitles";
import { searchParams as subdlParams, subdl, toHit as subdlHit, unzip } from "./subdl";
import "../../test";

afterEach(() => mock.restore());

const movie: SubtitleQuery = {
  item: { imdbId: "tt0000033", kind: "movie", title: "Vellmar", year: 1979, ids: {} },
  path: "/lib/Vellmar (1979).mkv",
  originalName: "Vellmar.1979.1080p.BluRay-GRP.mkv",
  releaseName: "Vellmar.1979.1080p.BluRay-GRP",
  languages: ["en", "pt"],
  hash: "8e245d9679d31e12",
};
const episode: SubtitleQuery = {
  ...movie,
  item: { imdbId: "tt0000002", kind: "series", title: "Quiet Signal", ids: {} },
  season: 2,
  episode: 3,
  hash: undefined,
};

test("opensubtitles: params are alphabetical, ids numeric, shows use parent_imdb_id", () => {
  expect(osParams(movie)).toBe("ai_translated=exclude&imdb_id=33&languages=en%2Cpt-pt&moviehash=8e245d9679d31e12");
  expect(osParams(episode)).toBe(
    "ai_translated=exclude&episode_number=3&languages=en%2Cpt-pt&parent_imdb_id=2&season_number=2",
  );
});

test("opensubtitles: hit mapping", () => {
  expect(
    osHit({
      language: "pt-PT",
      release: "Vellmar.1979.1080p.BluRay-GRP",
      hearing_impaired: false,
      foreign_parts_only: true,
      moviehash_match: true,
      files: [{ file_id: 42 }],
    }),
  ).toEqual({
    provider: "opensubtitles",
    id: "42",
    language: "pt",
    release: "Vellmar.1979.1080p.BluRay-GRP",
    hearingImpaired: false,
    forced: true,
    hashMatch: true,
    machineTranslated: false,
  });
  expect(osHit({ language: null, files: [{ file_id: 1 }] })).toBeUndefined();
  expect(osHit({ language: "en", files: [] })).toBeUndefined();
});

const script = (responses: (() => Response)[]) => {
  const urls: string[] = [];
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: string | URL | Request) => {
        urls.push(String(input instanceof Request ? input.url : input));
        return Promise.resolve(
          responses[Math.min(urls.length - 1, responses.length - 1)]?.() ?? new Response("", { status: 500 }),
        );
      },
      { preconnect: fetch.preconnect },
    ),
  );
  return urls;
};

test("opensubtitles: 406 pauses downloads until the quota resets", async () => {
  const urls = script([() => new Response("", { status: 406 })]);
  const p = opensubtitles("k");
  const hit = {
    provider: "opensubtitles",
    id: "1",
    language: "en",
    release: "",
    hearingImpaired: false,
    forced: false,
    hashMatch: false,
    machineTranslated: false,
  };
  expect(await p.download(hit)).toBeErr(expect.objectContaining({ message: expect.stringContaining("406") }));
  expect(await p.download(hit)).toBeErr(expect.objectContaining({ message: expect.stringContaining("quota") }));
  expect(urls).toEqual(["https://api.opensubtitles.com/api/v1/download"]);
});

test("opensubtitles: the check asks for no file, and only a refused key fails it", async () => {
  const answers = [403, 400, 406, 503];
  const urls = script(answers.map((status) => () => new Response("", { status })));
  const p = opensubtitles("k");
  expect(await p.test()).toMatchObject({ ok: false, code: "key_refused" });
  expect(await p.test()).toMatchObject({ ok: true, detail: "key ok" });
  expect(await p.test()).toMatchObject({ ok: true, detail: "key ok, no downloads left today" });
  expect(await p.test()).toEqual({
    name: "opensubtitles",
    ok: false,
    detail: "opensubtitles: HTTP 503 from api.opensubtitles.com",
  });
  expect(urls).toHaveLength(4);
});

test("opensubtitles: a config that still has a login loads, also without its key", () => {
  const names = (saved: object) =>
    subtitleProviders(v.parse(ProvidersSchema, { opensubtitles: saved })).map((p) => p.name);
  expect(names({ api_key: "k" })).toEqual(["opensubtitles"]);
  expect(names({ api_key: "k", user: "u", pass: 123 })).toEqual(["opensubtitles"]);
  expect(names({ user: "u", pass: "p" })).toEqual([]);
});

test("subdl: params and language codes", () => {
  expect(subdlParams("k", { ...movie, languages: ["en", "pt-br"] })).toContain("languages=EN%2CBR_PT");
  expect(subdlParams("k", episode)).toContain("type=tv&season_number=2&episode_number=3");
});

test("subdl: single files, packs with unpacked episode, packs without", () => {
  const base = { url: "/x.zip", language: "EN", releases: ["Vellmar.1979.1080p.BluRay-GRP"] };
  expect(subdlHit(base, undefined)).toMatchObject({
    id: "/x.zip",
    language: "en",
    release: "Vellmar.1979.1080p.BluRay-GRP",
  });
  expect(subdlHit({ ...base, language: "BR_PT", name: "Vellmar_HI_pt" }, undefined)).toMatchObject({
    language: "pt-br",
    hearingImpaired: true,
  });
  const pack = { ...base, episode_from: 1, episode_end: 10, unpack_files: [{ episode: 3, url: "/e3.srt" }] };
  expect(subdlHit(pack, 3)).toMatchObject({ id: "/e3.srt" });
  expect(subdlHit(pack, 4)).toBeUndefined();
  expect(subdlHit({ ...base, episode_from: 1, episode_end: 10 }, 3)).toBeUndefined();
  expect(subdlHit({ ...base, unpack_files: [{ episode: null, url: "/only.srt" }] }, undefined)).toMatchObject({
    id: "/only.srt",
  });
});

test("subdl: a full-season pack whose files carry no episode is not taken for one episode", () => {
  const pack = {
    url: "/subtitle/1538926-1121384.zip",
    language: "EN",
    release_name: "Small Town Radio.S01.BDRip-Bluray.x264-GRP",
    full_season: true,
    episode_from: null,
    episode_end: 0,
    unpack_files: Array.from({ length: 10 }, (_, i) => ({ episode: 0, url: `/subtitle/Ox5zVxsPfW/${i}` })),
  };
  expect(subdlHit(pack, 7)).toBeUndefined();
  expect(subdlHit({ ...pack, unpack_files: [{ episode: 7, url: "/e7.srt" }] }, 7)).toMatchObject({ id: "/e7.srt" });
});

const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le32 = (n: number) => [...le16(n & 0xffff), ...le16(Math.floor(n / 65536))];

const zip = (files: { name: string; data: Uint8Array; deflate?: boolean }[]) => {
  const locals: number[] = [];
  const central: number[] = [];
  for (const f of files) {
    const name = [...new TextEncoder().encode(f.name)];
    const body = f.deflate ? [...deflateRawSync(f.data)] : [...f.data];
    const method = f.deflate ? 8 : 0;
    const offset = locals.length;
    locals.push(
      ...le32(0x04034b50),
      ...le16(20),
      ...le16(0),
      ...le16(method),
      ...le32(0),
      ...le32(0),
      ...le32(body.length),
      ...le32(f.data.length),
      ...le16(name.length),
      ...le16(0),
      ...name,
      ...body,
    );
    central.push(
      ...le32(0x02014b50),
      ...le16(20),
      ...le16(20),
      ...le16(0),
      ...le16(method),
      ...le32(0),
      ...le32(0),
      ...le32(body.length),
      ...le32(f.data.length),
      ...le16(name.length),
      ...le16(0),
      ...le16(0),
      ...le16(0),
      ...le16(0),
      ...le32(0),
      ...le32(offset),
      ...name,
    );
  }
  const eocd = [
    ...le32(0x06054b50),
    ...le16(0),
    ...le16(0),
    ...le16(files.length),
    ...le16(files.length),
    ...le32(central.length),
    ...le32(locals.length),
    ...le16(0),
  ];
  return new Uint8Array([...locals, ...central, ...eocd]);
};

test("unzip: stored and deflated members", () => {
  const srt = new TextEncoder().encode("1\n00:00:01,000 --> 00:00:02,000\nhi\n");
  const files = unzip(
    zip([
      { name: "readme.txt", data: new Uint8Array([65]) },
      { name: "a.srt", data: srt, deflate: true },
    ]),
  );
  expect(files.map((r) => r.map((f) => f.name))).toBeOk(["readme.txt", "a.srt"]);
  expect(files.map((r) => new TextDecoder().decode(r[1]?.data))).toBeOk(new TextDecoder().decode(srt));
  expect(unzip(new Uint8Array([1, 2, 3]))).toBeErr();
});

test("subdl: download picks the subtitle out of the archive", async () => {
  const srt = new TextEncoder().encode("sub");
  script([
    () =>
      new Response(
        zip([
          { name: "x.nfo", data: new Uint8Array([1]) },
          { name: "x.srt", data: srt },
        ]),
      ),
  ]);
  const p = subdl({ api_key: "k" });
  const got = await p.download({
    provider: "subdl",
    id: "/x.zip",
    language: "en",
    release: "",
    hearingImpaired: false,
    forced: false,
    hashMatch: false,
    machineTranslated: false,
  });
  expect(got.map((b) => new TextDecoder().decode(b))).toBeOk("sub");
});

test("subdl: an unpacked episode link with no extension serves the subtitle itself", async () => {
  script([() => new Response("1\r\n00:00:12,698 --> 00:00:14,323\r\nWhat the hell?\r\n")]);
  const got = await subdl({ api_key: "k" }).download({
    provider: "subdl",
    id: "/subtitle/Vcsshb5tsb/DmqrnZVBMn",
    language: "en",
    release: "",
    hearingImpaired: false,
    forced: false,
    hashMatch: false,
    machineTranslated: false,
  });
  expect(got.map((b) => new TextDecoder().decode(b))).toBeOk(expect.stringContaining("What the hell?"));
});
