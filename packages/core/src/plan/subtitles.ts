import { basename, dirname, join } from "node:path";
import type { SubtitleHit, SubVariant, Target } from "@skoop/contract";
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
