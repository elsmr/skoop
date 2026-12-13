import { basename, dirname, join } from "node:path";
import type { SubtitleHit, SubVariant, Target, TorrentReader } from "@skoop/contract";
import { LANGUAGES, parseRelease, subtitleSuffix, isSubtitle } from "../vocabulary/parse";
import { attempt, attemptAsync, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "subtitles";

const stem = (f: string) => basename(f).replace(/\.[^.]+$/, "");

type Tag = { lang?: string; flag?: "forced" | "sdh" };

export const tagOf = (f: string): Tag => {
  const parts = subtitleSuffix(f).split(".").filter(Boolean);
  const last = parts.at(-1);
  const flag = last === "forced" || last === "sdh" ? last : undefined;
  const lang = parts.find((p) => p !== flag);
  return { lang, flag };
};

// Variants already served by sidecar files of this video. Forced tracks
// carry only foreign dialogue and do not count; a language-less "Title.srt"
// counts as "und".
export const sidecarSubtitles = (video: string, siblings: string[]): SubVariant[] =>
  siblings
    .filter((f) => isSubtitle(f) && basename(f).startsWith(`${stem(video)}.`))
    .map(tagOf)
    .filter((t) => t.flag !== "forced")
    .map((t) => ({ lang: t.lang ?? "und", sdh: t.flag === "sdh" }));

// ISO 639-2 bibliographic codes. Intl.Locale maps the terminology ones (fra, deu)
// to 639-1, but JSC leaves these as they are. Not in LANGUAGES, whose keys also
// match words in file names ("may", "per", "ice").
const BIBLIOGRAPHIC: Record<string, string> = {
  alb: "sq",
  arm: "hy",
  baq: "eu",
  bur: "my",
  chi: "zh",
  cze: "cs",
  dut: "nl",
  fre: "fr",
  geo: "ka",
  ger: "de",
  gre: "el",
  ice: "is",
  mac: "mk",
  may: "ms",
  per: "fa",
  rum: "ro",
  slo: "sk",
  tib: "bo",
  wel: "cy",
};

// ffprobe reports ISO 639-2 ("eng", "fre"); config and providers speak 639-1.
export const normalizeLanguage = (code: string) => {
  const c = code.toLowerCase();
  const known = LANGUAGES.get(c) ?? BIBLIOGRAPHIC[c];
  if (known) return known;
  return /^[a-z]{3}$/.test(c) ? new Intl.Locale(c).language : c;
};

// The commonest words of the languages most often mislabelled on subtitle
// sites; a language not listed is taken at its label.
const COMMON: Record<string, Set<string>> = Object.fromEntries(
  Object.entries({
    en: "the you i to a and it is that what this of we in not me my your have be are don't was",
    de: "ich du nicht das ist die und der sie es wir zu was ein mit den sich mir auf",
    fr: "je de le la est pas vous et que les un tu une il ce en des qui ça",
    es: "que de no el la es y a en lo un por qué me se los te las con",
    it: "che non di è il la un e per mi sono ti ma ho cosa lo una se",
    pt: "que não o de a e é um eu você se do da para com uma me os",
    nl: "ik de het je niet een is dat en van wat we hij zijn op met",
    ro: "nu și să e o ce în eu la de că un pe mai ești am este ne",
    pl: "nie to się w jest że na i co z mi ja tak do jak ale",
    sv: "jag det är inte du att och en som har vi på med för vad",
  }).map(([lang, words]) => [lang, new Set(words.split(" ").filter(Boolean))]),
);

// Whether a subtitle's text is in `lang`: no other listed language's common
// words outnumber its own. Too little text to tell reads as yes.
export const readsAs = (text: string, lang: string): boolean => {
  const own = COMMON[normalizeLanguage(lang)];
  const words = text
    .split("\n")
    .filter((l) => !/^\d+$|-->/.test(l.trim()))
    .join(" ")
    .toLowerCase()
    .match(/[\p{L}']+/gu);
  if (!own || !words || words.length < 50) return true;
  const hits = (set: Set<string>) => words.filter((w) => set.has(w)).length;
  const mine = hits(own);
  return Object.values(COMMON).every((set) => set === own || hits(set) <= mine);
};

export const missingSubtitles = (wanted: SubVariant[], present: SubVariant[]): SubVariant[] =>
  wanted.filter((w) => !present.some((p) => normalizeLanguage(p.lang) === w.lang && p.sdh === w.sdh));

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

const score = (h: SubtitleHit, t: Pick<Target, "releaseName" | "originalName">) =>
  (h.hashMatch ? 100 : 0) + Math.max(similarity(h.release, t.releaseName), similarity(h.release, t.originalName));

export const rankHits = (
  hits: SubtitleHit[],
  t: Pick<Target, "releaseName" | "originalName">,
  want: SubVariant,
): SubtitleHit[] =>
  hits
    .filter((h) => h.language === want.lang && h.hearingImpaired === want.sdh && !h.forced && !h.machineTranslated)
    .map((h) => ({ h, s: score(h, t) }))
    .toSorted((a, b) => b.s - a.s)
    .map(({ h }) => h);

export const subtitlePath = (video: string, { lang, sdh }: SubVariant) =>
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

type Bytes = Pick<TorrentReader, "size" | "read">;
const bytesOf = (path: string): RA<Bytes> =>
  fs(Bun.file(path).stat()).map(({ size }) => ({
    size,
    read: (offset, length) =>
      fs(
        Bun.file(path)
          .slice(offset, offset + length)
          .arrayBuffer(),
      ).map((b) => new Uint8Array(b)),
  }));

// A file still downloading is hashed through its reader, which fetches the
// head and tail pieces first.
export const hashFile = (src: string | Bytes): RA<string | undefined> =>
  (typeof src === "string" ? bytesOf(src) : okAsync(src)).andThen(({ size, read }) =>
    size < CHUNK * 2
      ? okAsync(undefined)
      : read(0, CHUNK).andThen((head) => read(size - CHUNK, CHUNK).map((tail) => movieHash(size, head, tail))),
  );
