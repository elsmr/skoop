import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SubtitleHit } from "@skoop/contract";
import { okAsync } from "@skoop/std/result";
import {
  decodeSubtitle,
  hashFile,
  missingSubtitles,
  movieHash,
  normalizeLanguage,
  rankHits,
  readsAs,
  sidecarSubtitles,
  subtitlePath,
} from "./subtitles";
import { posix } from "../test";

test("languages: ISO 639-2 terminology and bibliographic codes become 639-1, the rest pass through", () => {
  expect(["eng", "FRE", "fra", "ger", "swe", "cze", "wel", "und", "pt-br", "zz"].map(normalizeLanguage)).toEqual([
    "en",
    "fr",
    "fr",
    "de",
    "sv",
    "cs",
    "cy",
    "und",
    "pt-br",
    "zz",
  ]);
});

const video = "/lib/Movies/Harbor Lights (2017) [imdbid-tt1]/Harbor Lights (2017).mkv";

test("sidecar subtitles: same stem only, forced ignored, sdh flagged, bare srt is und", () => {
  const subs = sidecarSubtitles(video, [
    "Harbor Lights (2017).mkv",
    "Harbor Lights (2017).en.srt",
    "Harbor Lights (2017).fr.forced.srt",
    "Harbor Lights (2017).de.sdh.srt",
    "Harbor Lights (2017).srt",
    "Harbor Lights (2017) - Featurette.en.srt",
  ]);
  expect(subs.toSorted((a, b) => a.lang.localeCompare(b.lang))).toEqual([
    { lang: "de", sdh: true },
    { lang: "en", sdh: false },
    { lang: "und", sdh: false },
  ]);
});

const plain = (lang: string) => ({ lang, sdh: false });
const sdh = (lang: string) => ({ lang, sdh: true });

test("missing subtitles accept 639-2 codes from ffprobe and tell sdh from plain", () => {
  expect(missingSubtitles([plain("en"), plain("nl")], [plain("eng")])).toEqual([plain("nl")]);
  expect(missingSubtitles([plain("en")], [plain("en"), plain("fre")])).toEqual([]);
  expect(missingSubtitles([plain("en")], [sdh("eng")])).toEqual([plain("en")]);
  expect(missingSubtitles([sdh("en")], [plain("eng")])).toEqual([sdh("en")]);
  expect(missingSubtitles([plain("en"), sdh("en")], [sdh("eng")])).toEqual([plain("en")]);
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
    plain("en"),
  );
  expect(ranked.map((h) => h.id)).toEqual(["hash", "group", "source"]);
});

test("ranking: only the wanted flavour, sdh or plain", () => {
  const hits = [hit({ id: "sdh", hearingImpaired: true }), hit({ id: "plain" })];
  expect(rankHits(hits, target, plain("en")).map((h) => h.id)).toEqual(["plain"]);
  expect(rankHits(hits, target, sdh("en")).map((h) => h.id)).toEqual(["sdh"]);
});

test("subtitle path sits beside the video", () => {
  expect(posix(subtitlePath(video, plain("en")))).toBe(video.replace(/\.mkv$/, ".en.srt"));
  expect(posix(subtitlePath(video, sdh("en")))).toBe(video.replace(/\.mkv$/, ".en.sdh.srt"));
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
  const bytes = Buffer.concat([Buffer.from(head), Buffer.alloc(65536)]);
  await writeFile(file, bytes);
  expect(await hashFile(file)).toBeOk("0000000000020001");
});

test("moviehash: a file still downloading hashes the same through its reader, asking for the head and the tail only", async () => {
  const bytes = new Uint8Array(65536 * 3);
  bytes[0] = 1;
  const asked: number[][] = [];
  const reader = {
    size: bytes.length,
    read: (offset: number, length: number) => {
      asked.push([offset, length]);
      return okAsync(bytes.subarray(offset, offset + length));
    },
  };
  const dir = await mkdtemp(join(tmpdir(), "ds-hash-"));
  await writeFile(join(dir, "v.mkv"), bytes);
  expect(await hashFile(reader)).toEqual(await hashFile(join(dir, "v.mkv")));
  expect(asked).toEqual([
    [0, 65536],
    [131072, 65536],
  ]);
});

const cues = (lines: string[]) =>
  Array.from(
    { length: 40 },
    (_, i) =>
      `${i + 1}\n00:00:${String(i).padStart(2, "0")},000 --> 00:00:${String(i).padStart(2, "0")},900\n${lines[i % lines.length]}\n`,
  ).join("\n");
const english = cues([
  "What the hell is that?",
  "I don't know, but we have to go.",
  "Is it in the car?",
  "You and me, we can do this.",
]);
const romanian = cues([
  "Nu vi se reproșează nimic, deci dacă dumneavoastră...",
  "E mai grav de atât.",
  "Trebuie dus la veterinar.",
  "Fetele au școală, dragă, și nu pot să vină.",
]);

test("readsAs: a track labelled with one language and written in another is caught", () => {
  expect(readsAs(english, "en")).toBe(true);
  expect(readsAs(romanian, "en")).toBe(false);
  expect(readsAs(romanian, "ro")).toBe(true);
  expect(readsAs(romanian, "ja")).toBe(true);
  expect(readsAs("1\n00:00:01,000 --> 00:00:02,000\nOK.\n", "de")).toBe(true);
});
