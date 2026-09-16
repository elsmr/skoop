import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SubtitleHit } from "../types";
import {
  decodeSubtitle,
  hashFile,
  missingLanguages,
  movieHash,
  rankHits,
  sidecarLanguages,
  subtitlePath,
} from "./subtitles";
import "../test";

const video = "/lib/Movies/Harbor Lights (2017) [imdbid-tt1]/Harbor Lights (2017).mkv";

test("sidecar languages: same stem only, forced ignored, bare srt is und", () => {
  const langs = sidecarLanguages(video, [
    "Harbor Lights (2017).mkv",
    "Harbor Lights (2017).en.srt",
    "Harbor Lights (2017).fr.forced.srt",
    "Harbor Lights (2017).de.sdh.srt",
    "Harbor Lights (2017).srt",
    "Harbor Lights (2017) - Featurette.en.srt",
  ]);
  expect(langs.toSorted()).toEqual(["de", "en", "und"]);
});

test("missing languages accept 639-2 codes from ffprobe", () => {
  expect(missingLanguages(["en", "nl"], ["eng"])).toEqual(["nl"]);
  expect(missingLanguages(["en"], ["en", "fre"])).toEqual([]);
});

const hit = (over: Partial<SubtitleHit>): SubtitleHit => ({
  provider: "p",
  id: "x",
  language: "en",
  release: "",
  hearingImpaired: false,
  forced: false,
  hashMatch: false,
  machineTranslated: false,
  ...over,
});

const target = {
  releaseName: "Harbor.Lights.2017.1080p.WEB-GRP",
  originalName: "Harbor.Lights.2017.1080p.WEB-GRP.mkv",
};

test("ranking: hash beats group beats source; forced, MT and other languages drop out", () => {
  const ranked = rankHits(
    [
      hit({ id: "other-lang", language: "nl", hashMatch: true }),
      hit({ id: "forced", forced: true, hashMatch: true }),
      hit({ id: "mt", machineTranslated: true, hashMatch: true }),
      hit({ id: "source", release: "Harbor.Lights.2017.1080p.WEB-OTHER" }),
      hit({ id: "group", release: "Harbor.Lights.2017.720p.BluRay-GRP" }),
      hit({ id: "hash", hashMatch: true }),
    ],
    target,
    "en",
    "fallback",
  );
  expect(ranked.map((h) => h.id)).toEqual(["hash", "group", "source"]);
});

test("ranking: hearing-impaired policy", () => {
  const hits = [hit({ id: "sdh", hearingImpaired: true }), hit({ id: "plain" })];
  expect(rankHits(hits, target, "en", "fallback").map((h) => h.id)).toEqual(["plain", "sdh"]);
  expect(rankHits(hits, target, "en", "prefer").map((h) => h.id)).toEqual(["sdh", "plain"]);
  expect(rankHits(hits, target, "en", "never").map((h) => h.id)).toEqual(["plain"]);
});

test("subtitle path sits beside the video", () => {
  expect(subtitlePath(video, "en", false)).toBe(video.replace(/\.mkv$/, ".en.srt"));
  expect(subtitlePath(video, "en", true)).toBe(video.replace(/\.mkv$/, ".en.sdh.srt"));
});

test("decode: utf-8 with BOM, windows-1252 fallback, CRLF to LF", () => {
  expect(decodeSubtitle(new Uint8Array([0xef, 0xbb, 0xbf, 0x41, 0x0d, 0x0a, 0x42]))).toBe("A\nB");
  expect(decodeSubtitle(new Uint8Array([0xe9, 0x0d, 0x0a]))).toBe("é\n");
});

test("moviehash: size plus little-endian words; too small is undefined", async () => {
  const size = 65536 * 2;
  const head = new Uint8Array(65536);
  head[0] = 1;
  expect(movieHash(size, head, new Uint8Array(65536))).toBe("0000000000020001");
  expect(movieHash(1000, head, head)).toBeUndefined();
  const dir = await mkdtemp(join(tmpdir(), "ds-hash-"));
  const file = join(dir, "v.mkv");
  await writeFile(file, Buffer.concat([Buffer.from(head), Buffer.alloc(65536)]));
  expect(await hashFile(file)).toBeOk("0000000000020001");
});
