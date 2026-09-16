import { basename, dirname, extname, join } from "node:path";
import { attempt, attemptAsync, okAsync, type RA } from "../result";
import type { SubtitleHit, Target } from "../types";
import { LANGUAGES, parseRelease, SUBTITLE_EXT, subtitleSuffix } from "../vocabulary/parse";

const SCOPE = "subtitles";

export type HiPolicy = "never" | "fallback" | "prefer";

const ext = (f: string) => extname(f).slice(1).toLowerCase();
const stem = (f: string) => basename(f).replace(/\.[^.]+$/, "");

type Tag = { lang?: string; flag?: "forced" | "sdh" };

export const tagOf = (f: string): Tag => {
  const parts = subtitleSuffix(f).split(".").filter(Boolean);
  const last = parts.at(-1);
  const flag = last === "forced" || last === "sdh" ? last : undefined;
  const lang = parts.find((p) => p !== flag);
  return { lang, flag };
};

// Languages already served by sidecar files of this video. Forced tracks
// carry only foreign dialogue and do not count; a language-less "Title.srt"
// counts as "und".
export const sidecarLanguages = (video: string, siblings: string[]): string[] =>
  siblings
    .filter((f) => SUBTITLE_EXT.has(ext(f)) && basename(f).startsWith(`${stem(video)}.`))
    .map(tagOf)
    .filter((t) => t.flag !== "forced")
    .map((t) => t.lang ?? "und");

// ffprobe reports ISO 639-2 ("eng"); config and providers speak 639-1.
export const normalizeLanguage = (code: string) => LANGUAGES.get(code.toLowerCase()) ?? code.toLowerCase();

export const missingLanguages = (wanted: string[], present: Iterable<string>) => {
  const have = new Set([...present].map(normalizeLanguage));
  return wanted.filter((l) => !have.has(l));
};

// How well a subtitle's release tag matches ours: same group is what keeps
// timings in sync; source and resolution are weaker hints of the same cut.
const similarity = (a: string, b: string) => {
  const pa = parseRelease(a);
  const pb = parseRelease(b);
  return (
    (pa.group && pb.group && pa.group.toLowerCase() === pb.group.toLowerCase() ? 30 : 0) +
    (pa.source && pa.source === pb.source ? 10 : 0) +
    (pa.resolution && pa.resolution === pb.resolution ? 5 : 0)
  );
};

const score = (h: SubtitleHit, t: Pick<Target, "releaseName" | "originalName">, hi: HiPolicy) =>
  (h.hashMatch ? 100 : 0) +
  Math.max(similarity(h.release, t.releaseName), similarity(h.release, t.originalName)) +
  (h.hearingImpaired ? (hi === "prefer" ? 20 : hi === "fallback" ? -20 : 0) : 0);

export const rankHits = (
  hits: SubtitleHit[],
  t: Pick<Target, "releaseName" | "originalName">,
  lang: string,
  hi: HiPolicy,
): SubtitleHit[] =>
  hits
    .filter((h) => h.language === lang && !h.forced && !h.machineTranslated && (hi !== "never" || !h.hearingImpaired))
    .map((h) => ({ h, s: score(h, t, hi) }))
    .toSorted((a, b) => b.s - a.s)
    .map(({ h }) => h);

export const subtitlePath = (video: string, lang: string, sdh: boolean) =>
  join(dirname(video), `${stem(video)}.${lang}${sdh ? ".sdh" : ""}.srt`);

// UTF-8 when it decodes cleanly, else the Windows codepage most legacy
// uploads use. Players agree on LF; a BOM is dropped by the decoder.
export const decodeSubtitle = (bytes: Uint8Array): string =>
  attempt(SCOPE, () => new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    .unwrapOr(new TextDecoder("windows-1252").decode(bytes))
    .replace(/\r\n?/g, "\n");

const CHUNK = 65536;
const MASK = (1n << 64n) - 1n;

const sumWords = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength - (bytes.byteLength % 8));
  return Array.from({ length: view.byteLength / 8 }, (_, i) => view.getBigUint64(i * 8, true)).reduce(
    (acc, w) => (acc + w) & MASK,
    0n,
  );
};

// OpenSubtitles moviehash: size + the 64-bit little-endian words of the first
// and last 64 KB. Content-based, so it survives our rename.
export const movieHash = (size: number, head: Uint8Array, tail: Uint8Array): string | undefined =>
  size < CHUNK * 2
    ? undefined
    : ((BigInt(size) + sumWords(head) + sumWords(tail)) & MASK).toString(16).padStart(16, "0");

const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const chunk = (path: string, start: number, end: number) =>
  fs(Bun.file(path).slice(start, end).arrayBuffer()).map((b) => new Uint8Array(b));

export const hashFile = (path: string): RA<string | undefined> =>
  fs(Bun.file(path).stat()).andThen(({ size }) =>
    size < CHUNK * 2
      ? okAsync(undefined)
      : chunk(path, 0, CHUNK).andThen((head) =>
          chunk(path, size - CHUNK, size).map((tail) => movieHash(size, head, tail)),
        ),
  );
