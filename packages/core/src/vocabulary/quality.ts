import type { Release } from "../types";
import { type Codec, type Hdr, type Parsed, parseRelease, RESOLUTIONS, type Resolution, type Source } from "./parse";

export type Kind = "movie" | "episode";

export type Window = { min: number; max: number };

// Every preference is an ordered list, best first. For resolutions, hdr and
// codecs an absent value is a rejection; for sources it is merely no bonus
// (many good releases carry no recognisable source tag).
export type Profile = {
  resolutions: Resolution[];
  hdr: Hdr[];
  sources: Source[];
  codecs: Codec[];
  // ISO 639-1 codes. Untagged releases are the original language and pass.
  audio: string[];
  reject: string[];
  min_seeders: number;
  // Mbps window per resolution; a resolution without one has no size check.
  bitrate: Partial<Record<Resolution, Window>>;
};

// Loose shape as it comes from config: every key optional, unknown strings
// tolerated at the type level and validated by `resolveProfile`.
export type ProfileInput = Partial<{
  label: string;
  base: string;
  resolutions: string[];
  hdr: string[];
  sources: string[];
  codecs: string[];
  audio: string[];
  reject: string[];
  min_seeders: number;
  bitrate: Record<string, Partial<Window>>;
}>;

const REJECT = ["cam", "hdts", "telesync", "telecine", "hdcam", "korsub", "hc"];

// Mbps. Real-world: 2160p WEB-DL 12–30, x265 rips 4–10, UHD remux 50–100;
// 1080p WEB-DL 5–12, x265 rips 1.5–4, BluRay encode 8–18, remux 25–40.
const HD_BITRATE: Profile["bitrate"] = {
  "2160p": { min: 6, max: 60 },
  "1440p": { min: 4, max: 40 },
  "1080p": { min: 2, max: 25 },
  "720p": { min: 1, max: 8 },
  "480p": { min: 0.5, max: 3 },
};

const UHD: Profile = {
  resolutions: ["2160p", "1080p", "720p"],
  hdr: ["hdr", "dv+hdr", "sdr", "dv"],
  sources: ["web", "bluray", "remux", "hdtv"],
  codecs: ["x265", "x264", "av1"],
  audio: ["en"],
  reject: REJECT,
  min_seeders: 5,
  bitrate: HD_BITRATE,
};

const HD: Profile = {
  resolutions: ["1080p", "2160p", "720p"],
  hdr: ["sdr", "hdr", "dv+hdr", "dv"],
  sources: ["web", "bluray", "remux", "hdtv"],
  codecs: ["x265", "x264", "av1"],
  audio: ["en"],
  reject: REJECT,
  min_seeders: 5,
  bitrate: HD_BITRATE,
};

const COMPACT: Profile = {
  resolutions: ["1080p", "720p"],
  hdr: ["sdr", "hdr", "dv+hdr", "dv"],
  sources: ["web", "bluray", "remux", "hdtv"],
  codecs: ["x265"],
  audio: ["en"],
  reject: REJECT,
  min_seeders: 5,
  bitrate: { "1080p": { min: 1.5, max: 6 }, "720p": { min: 0.8, max: 3 } },
};

export const BUILTIN: Record<string, Profile> = { uhd: UHD, hd: HD, compact: COMPACT };
// What a person sees where a profile is chosen; the key stays the id.
export const BUILTIN_LABELS: Record<string, string> = {
  uhd: "4K, HDR preferred",
  hd: "1080p",
  compact: "Compact 1080p, x265",
};
export const BUILTINS = { uhd: UHD, hd: HD, compact: COMPACT };

export const DEFAULT_PROFILE = "uhd";

const HDRS: Hdr[] = ["dv+hdr", "dv", "hdr", "sdr"];
const SOURCES: Source[] = ["remux", "bluray", "web", "hdtv", "dvd", "cam"];
const CODECS: Codec[] = ["x265", "x264", "av1"];

const only = <T extends string>(known: readonly T[], xs: string[] | undefined): T[] | undefined =>
  xs?.filter((x): x is T => known.some((k) => k === x));

// Layers, most specific last: builtin ← named profile (and its `base`) ←
// `[quality]` keys ← per-kind ← per-title / --profile. Each layer replaces
// whole keys; `bitrate` merges per resolution.
export const layer = (base: Profile, over: ProfileInput | undefined): Profile =>
  over
    ? {
        resolutions: only<Resolution>(RESOLUTIONS, over.resolutions) ?? base.resolutions,
        hdr: only<Hdr>(HDRS, over.hdr) ?? base.hdr,
        sources: only<Source>(SOURCES, over.sources) ?? base.sources,
        codecs: only<Codec>(CODECS, over.codecs) ?? base.codecs,
        audio: over.audio ?? base.audio,
        reject: over.reject ?? base.reject,
        min_seeders: over.min_seeders ?? base.min_seeders,
        bitrate: over.bitrate
          ? Object.fromEntries(
              RESOLUTIONS.flatMap((r) => {
                const b = base.bitrate[r];
                const w = { ...b, ...over.bitrate?.[r] };
                return w.min !== undefined && w.max !== undefined
                  ? [[r, { min: w.min, max: w.max }]]
                  : b
                    ? [[r, b]]
                    : [];
              }),
            )
          : base.bitrate,
      }
    : base;

// A named profile: builtin, or a user profile layered on its `base`
// (default: the default builtin, also for a `base` that names nothing). A
// `base` chain that loops back is unknown.
export const namedProfile = (
  name: string,
  user: Record<string, ProfileInput>,
  seen: ReadonlySet<string> = new Set(),
): Profile | undefined => {
  const builtin = BUILTIN[name];
  if (builtin) return builtin;
  const u = user[name];
  if (!u || seen.has(name)) return undefined;
  if (!u.base || !(u.base in user || u.base in BUILTIN)) return layer(UHD, u);
  const base = namedProfile(u.base, user, new Set([...seen, name]));
  return base ? layer(base, u) : undefined;
};

export type QualityConfig = ProfileInput & {
  profile?: string;
  movie?: ProfileInput;
  episode?: ProfileInput;
};

// Which named profile applies (title pin > --profile > [quality].profile >
// default), then the global `[quality]` and per-kind keys as tweaks on top.
export const resolveProfile = (
  quality: QualityConfig,
  profiles: Record<string, ProfileInput>,
  kind: Kind,
  pick: { title?: string; flag?: string } = {},
): { name: string; profile: Profile } | { name: string; profile?: undefined } => {
  const name = pick.title ?? pick.flag ?? quality.profile ?? DEFAULT_PROFILE;
  const named = namedProfile(name, profiles);
  if (!named) return { name };
  return { name, profile: layer(layer(named, quality), quality[kind]) };
};

export const FALLBACK_RUNTIME: Record<Kind, number> = { movie: 110, episode: 45 };

export type Scored = {
  release: Release;
  parsed: Parsed;
  score: number;
  mbps?: number;
  rejected?: string;
  reasons: string[];
};

const rankScore = (list: string[], value: string | undefined, weight: number) => {
  const i = value ? list.indexOf(value) : -1;
  return i < 0 ? undefined : (list.length - i) * weight;
};

const rejectWord = (title: string, words: string[]) => {
  const lower = title.toLowerCase();
  return words.find((w) => new RegExp(`(^|[ ._\\-\\[(])${w}([ ._\\-\\])]|$)`, "i").test(lower));
};

export type ScoreInput = {
  release: Release;
  profile: Profile;
  // Total minutes of content the release covers (one episode, a whole season, a film).
  minutes: number;
  // Movies must name their source: a cam relabelled as "1080p x264" carries
  // none. TV airs digitally, so an untagged episode is fine.
  kind?: Kind;
};

const BITRATE_POINTS = 40;

// Higher bitrate inside the window is better, log-scaled: the step from 5 to
// 10 Mbps is worth as much as 10 to 20.
const bitrateScore = (mbps: number, w: Window) =>
  Math.round((BITRATE_POINTS * Math.log(mbps / w.min)) / Math.log(w.max / w.min));

// Untagged = original language, neutral. Tagged with something wanted (or
// MULTi): bonus. Tagged only with unwanted languages: heavy penalty, not a
// rejection — a dub may still be the only copy.
const audioScore = (tags: string[], wanted: string[]) => {
  if (tags.length === 0 || wanted.length === 0) return undefined;
  return tags.includes("multi") || tags.some((t) => wanted.includes(t)) ? 40 : -100;
};

export const score = ({ release, profile, minutes, kind }: ScoreInput): Scored => {
  const parsed = parseRelease(release.title);
  const mbps = release.sizeBytes ? (release.sizeBytes * 8) / 1e6 / (minutes * 60) : undefined;
  const base: Omit<Scored, "score"> = { release, parsed, mbps, reasons: [] };
  const window = parsed.resolution ? profile.bitrate[parsed.resolution] : undefined;

  const reject = rejectWord(release.title, profile.reject);
  if (reject) return { ...base, score: -1, rejected: `reject word "${reject}"` };
  if (parsed.source === "cam") return { ...base, score: -1, rejected: "cam/telesync source" };
  if (kind === "movie" && parsed.source === undefined)
    return { ...base, score: -1, rejected: "no source tag (web/bluray/remux) on a movie" };
  if ((release.seeders ?? 0) < profile.min_seeders)
    return { ...base, score: -1, rejected: `${release.seeders ?? 0} seeders < ${profile.min_seeders}` };
  if (parsed.resolution && !profile.resolutions.includes(parsed.resolution))
    return { ...base, score: -1, rejected: `${parsed.resolution} not in profile` };
  if (!profile.hdr.includes(parsed.hdr)) return { ...base, score: -1, rejected: `${parsed.hdr} not in profile` };
  if (parsed.codec && !profile.codecs.includes(parsed.codec))
    return { ...base, score: -1, rejected: `${parsed.codec} not in profile` };
  if (mbps !== undefined && window && mbps > window.max)
    return { ...base, score: -1, rejected: `${mbps.toFixed(1)} Mbps > ${window.max}` };
  if (mbps !== undefined && window && mbps < window.min)
    return { ...base, score: -1, rejected: `${mbps.toFixed(1)} Mbps < ${window.min}` };

  const parts: [string, number | undefined][] = [
    ["resolution", rankScore(profile.resolutions, parsed.resolution, 100)],
    ["hdr", rankScore(profile.hdr, parsed.hdr, 20)],
    ["source", rankScore(profile.sources, parsed.source, 30)],
    ["codec", rankScore(profile.codecs, parsed.codec, 10)],
    ["bitrate", mbps !== undefined && window ? bitrateScore(mbps, window) : undefined],
    ["audio", audioScore(parsed.audio, profile.audio)],
    ["seeders", Math.min(50, Math.log2((release.seeders ?? 0) + 1) * 8)],
    ["proper", parsed.proper ? 10 : undefined],
    ["size known", release.sizeBytes ? 5 : undefined],
  ];
  const kept = parts.filter((p): p is [string, number] => p[1] !== undefined);
  return {
    ...base,
    score: Math.round(kept.reduce((sum, [, v]) => sum + v, 0)),
    reasons: kept.map(([k, v]) => `${k} ${v < 0 ? "" : "+"}${v.toFixed(0)}`),
  };
};

export const rank = (input: Omit<ScoreInput, "release"> & { releases: Release[] }): Scored[] =>
  input.releases.map((release) => score({ ...input, release })).toSorted((a, b) => b.score - a.score);
