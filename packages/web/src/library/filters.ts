import type { Resolution } from "@skoop/contract";
import { m as msg } from "@/paraglide/messages";
import { freshEpisode, isActive, isFollowing, missingSubs, playable, type Title, unreleased } from "@/library/model";

export type Tab = "all" | "movie" | "series";
export type Sort = "title" | "year" | "added" | "imdb" | "rt";
export const SORTS: { id: Sort; label: () => string }[] = [
  { id: "title", label: msg.title },
  { id: "year", label: msg.sort_year_newest },
  { id: "added", label: msg.recently_added },
  { id: "imdb", label: msg.sort_imdb_rating },
  { id: "rt", label: msg.sort_rt_score },
];
export const isSort = (v: string | null): v is Sort => SORTS.some((x) => x.id === v);
export type Runtime = "short" | "medium" | "long";
export type ShowStatus = "continuing" | "ended";
export type SizeBucket = "small" | "medium" | "large";
// `imdb` and `rt` are minimums (0–10, 0–100); `years` is inclusive, either end
// open. Booleans are "only those"; lists are "any of", empty = all.
export type Filters = {
  active: boolean;
  following: boolean;
  noSubs: boolean;
  years: { from?: number; to?: number };
  imdb?: number;
  rt?: number;
  runtime: Runtime[];
  genres: string[];
  language?: string;
  // Series
  status: ShowStatus[];
  missing: boolean;
  complete: boolean;
  fresh: boolean;
  // Movies
  unreleased: boolean;
  unrated: boolean;
  extras: boolean;
  // Files (from the daemon's scan)
  resolution: Resolution[];
  hdr: boolean;
  dolby: boolean;
  playable: boolean;
  embeddedSubs: boolean;
  size?: SizeBucket;
};
export const NO_FILTERS: Filters = {
  active: false,
  following: false,
  noSubs: false,
  years: {},
  runtime: [],
  genres: [],
  status: [],
  missing: false,
  complete: false,
  fresh: false,
  unreleased: false,
  unrated: false,
  extras: false,
  resolution: [],
  hdr: false,
  dolby: false,
  playable: false,
  embeddedSubs: false,
};
export const RESOLUTIONS: { id: Resolution; label: string }[] = [
  { id: "2160p", label: "4K" },
  { id: "1440p", label: "1440p" },
  { id: "1080p", label: "1080p" },
  { id: "720p", label: "720p" },
  { id: "480p", label: "SD" },
];
export const isResolution = (v: string): v is Resolution => RESOLUTIONS.some((x) => x.id === v);
export const SIZES: { id: SizeBucket; label: () => string; test: (gb: number) => boolean }[] = [
  { id: "small", label: msg.size_small, test: (g) => g < 2 },
  { id: "medium", label: msg.size_medium, test: (g) => g >= 2 && g <= 8 },
  { id: "large", label: msg.size_large, test: (g) => g > 8 },
];
export const isSize = (v: string | null): v is SizeBucket => SIZES.some((x) => x.id === v);
export const RUNTIMES: { id: Runtime; label: () => string; test: (min: number) => boolean }[] = [
  { id: "short", label: msg.runtime_short, test: (m) => m < 90 },
  { id: "medium", label: msg.runtime_medium, test: (m) => m >= 90 && m <= 150 },
  { id: "long", label: msg.runtime_long, test: (m) => m > 150 },
];
export const isRuntime = (v: string): v is Runtime => RUNTIMES.some((x) => x.id === v);
export const isShowStatus = (v: string): v is ShowStatus => v === "continuing" || v === "ended";
export const IMDB_MIN = [6, 7, 8];
export const RT_MIN = [60, 75, 90];

// Genres and languages present in the library, for the filter menus.
export const facets = (titles: Title[]) => ({
  genres: [...new Set(titles.flatMap((t) => t.item?.genres ?? []))].toSorted(),
  languages: [...new Set(titles.flatMap((t) => (t.item?.language ? [t.item.language] : [])))].toSorted(),
});

type Test = (t: Title) => boolean;
// One entry per control in the filter menu, undefined while it is off.
const tests = (f: Filters): (Test | undefined)[] => {
  const { years, imdb, rt, language } = f;
  const size = SIZES.find((s) => s.id === f.size);
  return [
    f.active ? (t) => t.downloads.some(isActive) : undefined,
    f.following ? isFollowing : undefined,
    f.noSubs ? missingSubs : undefined,
    years.from !== undefined || years.to !== undefined
      ? (t) => t.year !== undefined && t.year >= (years.from ?? -Infinity) && t.year <= (years.to ?? Infinity)
      : undefined,
    imdb !== undefined ? (t) => (t.item?.ratings?.imdb ?? -1) >= imdb : undefined,
    rt !== undefined ? (t) => (t.item?.ratings?.rottenTomatoes ?? -1) >= rt : undefined,
    f.runtime.length > 0
      ? (t) => {
          const min = t.item?.runtimeMin;
          return min !== undefined && RUNTIMES.some((r) => f.runtime.includes(r.id) && r.test(min));
        }
      : undefined,
    f.genres.length > 0 ? (t) => (t.item?.genres ?? []).some((g) => f.genres.includes(g)) : undefined,
    language !== undefined ? (t) => t.item?.language === language : undefined,
    f.status.length > 0
      ? (t) => t.kind !== "series" || (t.item?.status !== undefined && f.status.includes(t.item.status))
      : undefined,
    f.missing ? (t) => t.episodes !== undefined && t.episodes.owned < t.episodes.aired : undefined,
    f.complete
      ? (t) => t.episodes !== undefined && t.episodes.aired > 0 && t.episodes.owned >= t.episodes.aired
      : undefined,
    f.fresh ? (t) => freshEpisode(t) : undefined,
    f.unreleased ? (t) => unreleased(t) : undefined,
    f.unrated ? (t) => t.item?.ratings?.imdb === undefined && t.item?.ratings?.rottenTomatoes === undefined : undefined,
    f.extras ? (t) => (t.extras ?? 0) > 0 : undefined,
    f.resolution.length > 0
      ? (t) => t.media?.resolution !== undefined && f.resolution.includes(t.media.resolution)
      : undefined,
    f.hdr ? (t) => t.media?.hdr === true : undefined,
    f.dolby ? (t) => t.media?.dolby === true : undefined,
    f.playable ? (t) => playable(t.media) : undefined,
    f.embeddedSubs ? (t) => t.media?.subs === "embedded" : undefined,
    size ? (t) => t.media !== undefined && size.test(t.media.sizeBytes / 1e9) : undefined,
  ];
};
export const activeFilterCount = (f: Filters) => tests(f).filter(Boolean).length;

const collator = new Intl.Collator(undefined, { sensitivity: "base", ignorePunctuation: true });
const sortKey = (t: Title) => t.title.replace(/^(the|a|an)\s+/i, "");

// Unrated titles sink to the bottom.
const byScore = (score: (t: Title) => number | undefined) => (a: Title, b: Title) =>
  (score(b) ?? -1) - (score(a) ?? -1) || collator.compare(sortKey(a), sortKey(b));

const compare: Record<Sort, (a: Title, b: Title) => number> = {
  title: (a, b) => collator.compare(sortKey(a), sortKey(b)),
  year: (a, b) => (b.year ?? 0) - (a.year ?? 0) || collator.compare(sortKey(a), sortKey(b)),
  added: (a, b) => (b.addedAt ?? "").localeCompare(a.addedAt ?? "") || collator.compare(sortKey(a), sortKey(b)),
  imdb: byScore((t) => t.item?.ratings?.imdb),
  rt: byScore((t) => t.item?.ratings?.rottenTomatoes),
};

export const view = (titles: Title[], tab: Tab, f: Filters, sort: Sort, q: string) => {
  const needle = q.trim().toLowerCase();
  const on = [
    tab === "all" ? undefined : (t: Title) => t.kind === tab,
    needle ? (t: Title) => t.title.toLowerCase().includes(needle) || String(t.year ?? "").includes(needle) : undefined,
    ...tests(f),
  ].filter((p) => p !== undefined);
  return titles.filter((t) => on.every((p) => p(t))).toSorted(compare[sort]);
};
