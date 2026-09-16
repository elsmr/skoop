import { basename, dirname } from "node:path";

// Best first.
export const RESOLUTIONS = ["2160p", "1440p", "1080p", "720p", "480p"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

// Pixel dimensions onto the ladder release names use. Width counts too:
// a 3840×1600 scope master is 2160p, and 480p is the floor for anything SD.
export const resolutionOf = (height: number | undefined, width: number | undefined): Resolution | undefined => {
  const px = Math.max(height ?? 0, Math.round(((width ?? 0) * 9) / 16));
  return px === 0
    ? undefined
    : px >= 1600
      ? "2160p"
      : px >= 1300
        ? "1440p"
        : px >= 1000
          ? "1080p"
          : px >= 700
            ? "720p"
            : "480p";
};
export type Source = "remux" | "bluray" | "web" | "hdtv" | "dvd" | "cam";
// dv+hdr: Dolby Vision with an HDR10 base layer (plays everywhere); dv: DV
// only (green/purple on non-DV displays); hdr: HDR10/HDR10+/HLG.
export type Hdr = "dv+hdr" | "dv" | "hdr" | "sdr";
export type Codec = "x265" | "x264" | "av1";

export type Parsed = {
  type: "movie" | "episode" | "season-pack" | "unknown";
  title: string;
  year?: number;
  season?: number;
  episodes: number[];
  resolution?: Resolution;
  source?: Source;
  codec?: Codec;
  hdr: Hdr;
  // ISO 639-1 codes found in the name; "multi" for MULTi/DUAL. Empty means
  // untagged, i.e. the original language.
  audio: string[];
  proper: boolean;
  group?: string;
};

const SEP = "[ ._\\-]";
const YEAR = "((?:19|20)\\d{2})";

const EPISODE_RES = [
  new RegExp(`s(\\d{1,2})${SEP}?e(\\d{1,3})(?:${SEP}?-?${SEP}?e(\\d{1,3}))?`, "i"),
  new RegExp(`${SEP}(\\d{1,2})x(\\d{1,3})(?:${SEP}?-${SEP}?e(\\d{1,3}))?`, "i"),
  /episode[ ._-]?(\d{1,3})/i,
];
const SEASON_PACK_RE = new RegExp(
  `${SEP}(?:s(\\d{1,2})(?!${SEP}*e\\d)|season${SEP}?(\\d{1,2})|series${SEP}?(\\d{1,2}))`,
  "i",
);
const PAREN_YEAR_RE = new RegExp(`[\\[\\(]${YEAR}[\\]\\)]`);
const BARE_YEAR_RE = new RegExp(`(?<!^)${SEP}${YEAR}(?=${SEP}|$)`, "g");
const RESOLUTION_RE = /\b(2160p|1440p|1080[pi]|720p|480p|4k|uhd)\b/i;

const SOURCE_RES: [RegExp, Source][] = [
  [/\bremux\b/i, "remux"],
  [/\b(blu-?ray|bd-?rip|br-?rip)\b/i, "bluray"],
  [/\b(web-?dl|web-?rip|web|amzn|nf|atvp|dsnp|hmax)\b/i, "web"],
  [/\b(hdtv|pdtv)\b/i, "hdtv"],
  [/\b(dvd-?rip|dvd)\b/i, "dvd"],
  [/\b(cam|hdcam|ts|hdts|telesync|telecine|tc|hdtc)\b/i, "cam"],
];
const CODEC_RES: [RegExp, Codec][] = [
  [/\b(x265|h\.?265|hevc)\b/i, "x265"],
  [/\b(x264|h\.?264|avc)\b/i, "x264"],
  [/\bav1\b/i, "av1"],
];
const DV_RE = /\b(dolby[ ._-]?vision|dv|dovi)\b/i;
const HDR_RE = /\b(hdr10?\+?|hdr|hlg)\b/i;
const hdrOf = (s: string): Hdr => {
  const dv = DV_RE.test(s);
  const hdr = HDR_RE.test(s);
  return dv && hdr ? "dv+hdr" : dv ? "dv" : hdr ? "hdr" : "sdr";
};

// Language tags as they appear in release names. Two-letter values are the
// ISO codes profiles use in `audio`.
const AUDIO_TAGS: [RegExp, string][] = [
  [/\b(multi|dual[ ._-]?audio|dual)\b/i, "multi"],
  [/\b(eng|english)\b/i, "en"],
  [/\b(ita|italian)\b/i, "it"],
  [/\b(fre|fra|french|vff|vfq|vf2?|truefrench|vostfr)\b/i, "fr"],
  [/\b(ger|german|deutsch)\b/i, "de"],
  [/\b(spa|spanish|castellano|espa[nñ]ol|latino|lat)\b/i, "es"],
  [/\b(por|portuguese|pt-?br|dublado)\b/i, "pt"],
  [/\b(dut|dutch|nld?)\b/i, "nl"],
  [/\b(rus|russian)\b/i, "ru"],
  [/\b(hin|hindi)\b/i, "hi"],
  [/\b(tam|tamil)\b/i, "ta"],
  [/\b(tel|telugu)\b/i, "te"],
  [/\b(jpn|japanese)\b/i, "ja"],
  [/\b(kor|korean)\b/i, "ko"],
  [/\b(chi|zho|chinese|mandarin|cantonese)\b/i, "zh"],
  [/\b(pol|polish|lektor)\b/i, "pl"],
  [/\b(tur|turkish)\b/i, "tr"],
  [/\b(swe|swedish)\b/i, "sv"],
  [/\b(nor|norwegian)\b/i, "no"],
  [/\b(dan|danish)\b/i, "da"],
  [/\b(fin|finnish)\b/i, "fi"],
];
const audioOf = (s: string) => [...new Set(AUDIO_TAGS.filter(([re]) => re.test(s)).map(([, code]) => code))];
const PROPER_RE = /\b(proper|repack|rerip)\b/i;
const TOKENS_RE =
  /\b(2160p|1440p|1080[pi]|720p|480p|4k|uhd|remux|web|webrip|web-?dl|blu-?ray|bd-?rip|br-?rip|hdtv|hdrip|dvdrip|cam|hdts|hdr10?\+?|dv|dd[p+]?5?\.?1|atmos|h\.?26[45]|x26[45]|hevc|avc|aac|ac3|10bit|proper|repack|extended|remastered|uncut|imax|multi|amzn|nf|atvp|dsnp)\b/i;

export const VIDEO_EXT = new Set(["mkv", "mp4", "avi", "m4v", "mov", "wmv", "ts", "webm", "mpg", "mpeg"]);
export const SUBTITLE_EXT = new Set(["srt", "sub", "ass", "ssa", "vtt", "idx"]);

// Providers name genres differently (TMDB "Science Fiction", OMDB "Sci-Fi",
// TV lists "Action & Adventure"); one vocabulary so a filter matches across them.
const GENRE: Record<string, string[]> = {
  "sci-fi": ["Science Fiction"],
  scifi: ["Science Fiction"],
  "science-fiction": ["Science Fiction"],
  "sci-fi & fantasy": ["Science Fiction", "Fantasy"],
  "action & adventure": ["Action", "Adventure"],
  "war & politics": ["War", "Politics"],
  kids: ["Family"],
  children: ["Family"],
  talk: ["Talk Show"],
  news: ["News"],
  soap: ["Soap"],
  reality: ["Reality"],
  "tv movie": ["TV Movie"],
};
export const genres = (raw: (string | undefined | null)[]): string[] | undefined => {
  const out = raw
    .flatMap((g) => (g ?? "").split(/,\s*/))
    .map((g) => g.trim())
    .filter(Boolean)
    .flatMap((g) => GENRE[g.toLowerCase()] ?? [g.replace(/\b\w/g, (c) => c.toUpperCase())]);
  const uniq = [...new Set(out)];
  return uniq.length ? uniq : undefined;
};

export const LANGUAGES = new Map<string, string>(
  Object.entries({
    english: "en",
    eng: "en",
    french: "fr",
    fre: "fr",
    fra: "fr",
    spanish: "es",
    spa: "es",
    german: "de",
    ger: "de",
    deu: "de",
    italian: "it",
    ita: "it",
    portuguese: "pt",
    por: "pt",
    brazilian: "pt-BR",
    dutch: "nl",
    dut: "nl",
    nld: "nl",
    swedish: "sv",
    norwegian: "no",
    danish: "da",
    finnish: "fi",
    polish: "pl",
    czech: "cs",
    russian: "ru",
    rus: "ru",
    ukrainian: "uk",
    turkish: "tr",
    greek: "el",
    hebrew: "he",
    arabic: "ar",
    ara: "ar",
    hindi: "hi",
    chinese: "zh",
    chi: "zh",
    zho: "zh",
    japanese: "ja",
    jpn: "ja",
    korean: "ko",
    kor: "ko",
    thai: "th",
    vietnamese: "vi",
    indonesian: "id",
    romanian: "ro",
    hungarian: "hu",
    bulgarian: "bg",
    croatian: "hr",
  }),
);

// Language from a suffix ("….en.srt"), a token in the name ("21_Portuguese.srt",
// "English (SDH).srt") or a parent folder ("Subs-French/"). Unknown → "und".
// Returns ".en", ".en.sdh", ".fr.forced" … or "" when no language is
// recognisable, so "Title.srt" stays "Title.srt" across runs. A trailing
// ".N" is the collision counter from an earlier run, not part of the name.
export const subtitleSuffix = (f: string) => {
  const name = basename(f)
    .replace(/\.[^.]+$/, "")
    .replace(/\.\d+$/, "");
  const flags = /(^|[._ (-])(forced)([._ )-]|$)/i.test(name)
    ? ".forced"
    : /(^|[._ (-])(sdh|hi|cc)([._ )-]|$)/i.test(name)
      ? ".sdh"
      : "";
  const suffix = name.match(/\.([a-z]{2,3}(?:-[a-z]{2})?)(?:\.(?:forced|sdh|hi))?$/i)?.[1]?.toLowerCase();
  if (suffix && (suffix.length === 2 || LANGUAGES.has(suffix))) return `.${LANGUAGES.get(suffix) ?? suffix}${flags}`;
  const tokens = [
    ...name.toLowerCase().split(/[^a-z]+/),
    ...basename(dirname(f))
      .toLowerCase()
      .split(/[^a-z]+/),
  ];
  const hit = tokens.find((t) => LANGUAGES.has(t));
  return hit ? `.${LANGUAGES.get(hit)}${flags}` : flags;
};
const EXT_RE = new RegExp(`.(${[...VIDEO_EXT, ...SUBTITLE_EXT].join("|")})$`, "i");
const stripExt = (name: string) => name.replace(EXT_RE, "");

const matchIndex = (s: string, re: RegExp) => {
  const m = s.match(re);
  return m?.index;
};

const lastBareYearIndex = (s: string) => {
  const all = [...s.matchAll(BARE_YEAR_RE)];
  const last = all.at(-1);
  return last?.index === undefined ? undefined : last.index + 1;
};

// The title ends at the earliest signal. A parenthesised year wins outright
// because titles can contain years ("Harbor Lights 2049 (2017)"); otherwise the
// *last* bare year is the release year ("1917.2019.1080p").
const findCut = (s: string): number => {
  const paren = matchIndex(s, PAREN_YEAR_RE);
  if (paren !== undefined) return paren;
  const bracket = s.search(/[[(]/);
  const candidates = [
    lastBareYearIndex(s),
    ...[...EPISODE_RES, SEASON_PACK_RE, RESOLUTION_RE, TOKENS_RE].map((re) => matchIndex(s, re)),
    bracket > 0 ? bracket : undefined,
  ].filter((i): i is number => i !== undefined);
  return candidates.length ? Math.min(...candidates) : -1;
};

const cleanTitle = (raw: string) =>
  raw
    .replace(/[._]+/g, " ")
    .replace(/[[(]\s*(?:tmdbid-|imdbid-)?[\w .-]*[\])]/g, " ")
    .replace(/-[^- ]{2,20}$/, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[- ]+|[- ]+$/g, "")
    .trim();

const findYear = (s: string) => {
  const paren = s.match(PAREN_YEAR_RE);
  if (paren) return Number(paren[1]);
  const last = [...s.matchAll(BARE_YEAR_RE)].at(-1);
  return last ? Number(last[1]) : undefined;
};

const firstTag = <T>(s: string, table: [RegExp, T][]) => table.find(([re]) => re.test(s))?.[1];

const normalizeResolution = (r?: string): Resolution | undefined => {
  const v = r?.toLowerCase();
  if (v === "4k" || v === "uhd") return "2160p";
  if (v === "1080i") return "1080p";
  return RESOLUTIONS.find((known) => known === v);
};

const findGroup = (s: string) => s.match(/-([a-z0-9]{2,20})(?:\[[^\]]*\])?$/i)?.[1];

// The first two patterns carry a season; the bare "episode N" form does not.
const episodeMatch = (s: string) =>
  EPISODE_RES.flatMap((re, idx) => {
    const m = s.match(re);
    if (!m) return [];
    const nums = m.slice(1).filter(Boolean).map(Number);
    return [idx < 2 ? { season: nums[0], episodes: nums.slice(1) } : { season: undefined, episodes: nums }];
  })[0];

export const parseRelease = (name: string): Parsed => {
  const base = stripExt(name);
  const cut = findCut(base);
  // Language and HDR words are ambiguous inside titles ("The Italian Job");
  // only the tag tail counts for those.
  const tail = cut > 0 ? base.slice(cut) : cut === 0 ? base : "";
  const common = {
    title: cleanTitle(cut > 0 ? base.slice(0, cut) : base),
    year: findYear(base),
    resolution: normalizeResolution(base.match(RESOLUTION_RE)?.[1]),
    source: firstTag(base, SOURCE_RES),
    codec: firstTag(base, CODEC_RES),
    hdr: hdrOf(tail),
    audio: audioOf(tail),
    proper: PROPER_RE.test(base),
    group: findGroup(base),
  };
  const ep = episodeMatch(base);
  if (ep) return { type: "episode", ...common, ...ep };
  const pack = base.match(SEASON_PACK_RE);
  if (pack) return { type: "season-pack", ...common, season: Number(pack.slice(1).find(Boolean)), episodes: [] };
  return { type: common.year ? "movie" : "unknown", ...common, episodes: [] };
};

// Inside a season pack, files may carry only a bare number: "05.mkv", "Episode 5.mkv".
export const standaloneEpisode = (filename: string) => {
  const m = stripExt(filename).match(/(?:^|\D)(\d{1,3})(?:\D|$)/);
  return m ? Number(m[1]) : undefined;
};
