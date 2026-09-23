import type {
  EpisodeStats,
  Follow,
  Indexing,
  ItemDetail,
  LibraryRow,
  MediaItem,
  MediaSummary,
  Resolution,
  Snapshot,
  SubsSummary,
  WatchState,
  WatchView,
} from "@skoop/api";
import type { DownloadRow } from "@skoop/api";
import { useSyncExternalStore } from "react";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";

// One card. The library is the spine; downloads and follows attach to the title
// they are about, and a title only known from a download or a follow (not yet on
// disk) gets a card too, so what is coming sits next to what is here.
export type Title = {
  imdbId: string;
  kind: MediaItem["kind"];
  title: string;
  year?: number;
  poster?: string;
  item?: MediaItem;
  onDisk: boolean;
  addedAt?: string;
  subs?: SubsSummary;
  media?: MediaSummary;
  episodes?: EpisodeStats;
  extras?: number;
  // Still being looked up by the daemon: show a shimmer, not a placeholder.
  pending: boolean;
  downloads: DownloadRow[];
  follows: Follow[];
  // Files still waiting on what they need to play (a keyframe index), or that failed to get it.
  indexing: Indexing[];
};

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
// Genres and languages present in the library, for the filter menus.
export const facets = (titles: Title[]) => ({
  genres: [...new Set(titles.flatMap((t) => t.item?.genres ?? []))].toSorted(),
  languages: [...new Set(titles.flatMap((t) => (t.item?.language ? [t.item.language] : [])))].toSorted(),
});
// Whether this browser can decode every video codec of the title's files.
// Audio is not a blocker: the daemon re-encodes it.
const VIDEO_MIME: Record<string, string> = {
  h264: 'video/mp4; codecs="avc1.640028"',
  hevc: 'video/mp4; codecs="hvc1.1.6.L120.B0"',
  av1: 'video/mp4; codecs="av01.0.08M.08"',
  vp9: 'video/mp4; codecs="vp09.00.10.08"',
  vp8: 'video/webm; codecs="vp8"',
};
const tester = typeof document === "undefined" ? undefined : document.createElement("video");
export const playable = (m: MediaSummary | undefined) =>
  m !== undefined &&
  m.video.length > 0 &&
  m.video.every((c) => tester !== undefined && VIDEO_MIME[c] !== undefined && tester.canPlayType(VIDEO_MIME[c]) !== "");
// The file the card stands for: the movie, or where this user left off in
// the show, else the first episode on disk.
export const targetKey = (t: Title, watch?: WatchState) =>
  !t.onDisk ? undefined : t.kind === "movie" ? "movie" : (watch?.next[t.imdbId] ?? t.episodes?.firstOwned);
// The file the card's Play opens, when this browser can play it.
export const playKey = (t: Title, watch?: WatchState) => (playable(t.media) ? targetKey(t, watch) : undefined);
// This user's partway row for the file the card would play.
export const partwayMark = (t: Title, watch: WatchState | undefined, key: string | undefined) =>
  watch?.rows.find((r) => r.imdbId === t.imdbId && r.key === key && !r.watched && r.position > 0);
// Titles with something to pick up: a movie left partway, or a show with an
// episode to offer next. Most recently touched first. One the user took off
// the row stays off until they touch it again.
export const continueWatching = (titles: readonly Title[], watch: WatchState | undefined): Title[] => {
  if (!watch) return [];
  const touched = (t: Title): WatchView | undefined =>
    t.kind === "movie"
      ? partwayMark(t, watch, "movie")
      : watch.next[t.imdbId] === undefined
        ? undefined
        : watch.rows.filter((r) => r.imdbId === t.imdbId).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const hidden = (t: Title, at: string) => {
    const h = watch.hidden[t.imdbId];
    return h !== undefined && at <= h;
  };
  return titles
    .filter((t) => t.onDisk)
    .flatMap((t) => {
      const m = touched(t);
      return m && !hidden(t, m.updatedAt) ? [{ t, at: m.updatedAt }] : [];
    })
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .map((x) => x.t);
};
export const freshEpisode = (t: Title, now = Date.now()) =>
  t.episodes?.latestAired !== undefined && now - new Date(t.episodes.latestAired).getTime() < 7 * DAY;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// ISO date, UTC: what the API's releasableAt/aired compare against.
export const today = () => new Date().toISOString().slice(0, 10);

export const unreleased = (t: Title, day = today()) =>
  !t.onDisk && t.follows.some((f) => f.releasableAt !== null && f.releasableAt !== undefined && f.releasableAt > day);
export const RUNTIMES: { id: Runtime; label: () => string; test: (min: number) => boolean }[] = [
  { id: "short", label: msg.runtime_short, test: (m) => m < 90 },
  { id: "medium", label: msg.runtime_medium, test: (m) => m >= 90 && m <= 150 },
  { id: "long", label: msg.runtime_long, test: (m) => m > 150 },
];
export const isRuntime = (v: string): v is Runtime => RUNTIMES.some((x) => x.id === v);
export const isShowStatus = (v: string): v is ShowStatus => v === "continuing" || v === "ended";
export const IMDB_MIN = [6, 7, 8];
export const RT_MIN = [60, 75, 90];
export const activeFilterCount = (f: Filters) =>
  Number(f.active) +
  Number(f.following) +
  Number(f.noSubs) +
  Number(f.years.from !== undefined || f.years.to !== undefined) +
  Number(f.imdb !== undefined) +
  Number(f.rt !== undefined) +
  Number(f.runtime.length > 0) +
  Number(f.genres.length > 0) +
  Number(f.language !== undefined) +
  Number(f.status.length > 0) +
  Number(f.missing) +
  Number(f.complete) +
  Number(f.fresh) +
  Number(f.unreleased) +
  Number(f.unrated) +
  Number(f.extras) +
  Number(f.resolution.length > 0) +
  Number(f.hdr) +
  Number(f.dolby) +
  Number(f.playable) +
  Number(f.embeddedSubs) +
  Number(f.size !== undefined);
// Subtitles are "missing" when the enricher gave up or is still looking for at least one file.
export const missingSubs = (t: Title) => t.subs !== undefined && t.subs.pending + t.subs.failed > 0;

const ACTIVE = new Set(["downloading", "imported"]);
export const isActive = (j: DownloadRow) => ACTIVE.has(j.state);
const DAY = 86_400_000;
// Timestamps arrive as ISO 8601 (Response.json of a Date).
const utc = (ts: string) => Date.parse(ts);
// A failure shows on the card for a day, then only in the title's history.
// Removing a download yourself is recorded as failed too; that is not news.
export const isFailure = (j: DownloadRow) => j.state === "failed" && j.reason !== "removed";
export const isRecentFailure = (j: DownloadRow, h: Hidden, now = Date.now()) =>
  isFailure(j) && now - utc(j.updatedAt) < DAY && !hidden(j, h.downloads, h);

// Row-derived fields are the same objects while the library listing is; downloads
// and follows are reparsed from every snapshot, so those compare by value.
const same = (a: Title, b: Title) =>
  a.item === b.item &&
  a.subs === b.subs &&
  a.media === b.media &&
  a.episodes === b.episodes &&
  a.title === b.title &&
  a.kind === b.kind &&
  a.onDisk === b.onDisk &&
  a.pending === b.pending &&
  a.addedAt === b.addedAt &&
  a.extras === b.extras &&
  JSON.stringify(a.downloads) === JSON.stringify(b.downloads) &&
  JSON.stringify(a.follows) === JSON.stringify(b.follows) &&
  JSON.stringify(a.indexing) === JSON.stringify(b.indexing);

// A title keeps its identity across snapshots when nothing about it changed,
// so memoised cards skip. Only downloads a card shows are attached: in flight,
// seeding, or failed recently and not dismissed.
export const merge = (
  library: LibraryRow[] | undefined,
  snap: Snapshot | undefined,
  h: Hidden,
  prev: Title[] = [],
): Title[] => {
  const byId = new Map<string, Title>();
  for (const row of library ?? []) {
    byId.set(row.imdbId, {
      imdbId: row.imdbId,
      kind: row.kind,
      title: row.item?.title ?? row.folder.replace(/\s*\[imdbid-tt\d+\]\s*$/, ""),
      year: row.item?.year,
      poster: row.item?.poster,
      item: row.item,
      onDisk: true,
      addedAt: row.addedAt,
      subs: row.subs,
      media: row.media,
      episodes: row.episodes,
      extras: row.extras,
      pending: row.item === undefined,
      downloads: [],
      follows: [],
      indexing: [],
    });
  }
  const attach = (imdbId: string, item: MediaItem | undefined, kind: MediaItem["kind"]) => {
    const hit = byId.get(imdbId);
    if (hit) return hit;
    const fresh: Title = {
      imdbId,
      kind: item?.kind ?? kind,
      title: item?.title ?? imdbId,
      year: item?.year,
      poster: item?.poster,
      item,
      onDisk: false,
      pending: false,
      downloads: [],
      follows: [],
      indexing: [],
    };
    byId.set(imdbId, fresh);
    return fresh;
  };
  for (const download of snap?.downloads ?? [])
    if (isActive(download) || isRecentFailure(download, h))
      attach(download.imdbId, download.item, download.episodeKey === null ? "movie" : "series").downloads.push(
        download,
      );
  for (const f of snap?.follows ?? [])
    attach(f.imdbId, undefined, f.scope === "*" ? "movie" : "series").follows.push(f);
  for (const x of snap?.indexing ?? []) byId.get(x.imdbId)?.indexing.push(x);
  const was = new Map(prev.map((t) => [t.imdbId, t]));
  return [...byId.values()].map((t) => {
    const p = was.get(t.imdbId);
    return p && same(p, t) ? p : t;
  });
};

// What the card's ring series: a download in flight, else files being
// indexed. Indexing has a ratio only while the slow path runs; queued or on
// the fast path it is indeterminate.
export type Progress =
  | { kind: "download"; ratio: number; rate: number; count: number }
  | { kind: "indexing"; ratio?: number; count: number };
export const progress = (t: Title): Progress | undefined => {
  const dl = t.downloads.filter((j) => j.state === "downloading");
  if (dl.length > 0) {
    const sum = dl.reduce((acc, j) => acc + (j.torrent?.progress ?? 0), 0);
    return {
      kind: "download",
      ratio: sum / dl.length,
      rate: dl.reduce((acc, j) => acc + (j.torrent?.rateDown ?? 0), 0),
      count: dl.length,
    };
  }
  const ix = t.indexing.filter((x) => x.state === "pending");
  if (ix.length === 0) return undefined;
  const running = ix.filter((x) => x.ratio !== undefined);
  return {
    kind: "indexing",
    ratio: running.length ? running.reduce((acc, x) => acc + (x.ratio ?? 0), 0) / running.length : undefined,
    count: ix.length,
  };
};
export const indexingFailed = (t: Title) => t.indexing.some((x) => x.state === "failed");

const collator = new Intl.Collator(undefined, { sensitivity: "base", ignorePunctuation: true });
const sortKey = (t: Title) => t.title.replace(/^(the|a|an)\s+/i, "");

export const isFollowing = (t: Title) => t.follows.some((f) => f.state !== "done");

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
  return titles
    .filter((t) => tab === "all" || t.kind === tab)
    .filter((t) => !f.active || t.downloads.some(isActive))
    .filter((t) => !f.following || isFollowing(t))
    .filter((t) => !f.noSubs || missingSubs(t))
    .filter((t) => f.years.from === undefined || (t.year !== undefined && t.year >= f.years.from))
    .filter((t) => f.years.to === undefined || (t.year !== undefined && t.year <= f.years.to))
    .filter((t) => f.imdb === undefined || (t.item?.ratings?.imdb ?? -1) >= f.imdb)
    .filter((t) => f.rt === undefined || (t.item?.ratings?.rottenTomatoes ?? -1) >= f.rt)
    .filter(
      (t) =>
        f.runtime.length === 0 ||
        (t.item?.runtimeMin !== undefined &&
          RUNTIMES.some((r) => f.runtime.includes(r.id) && r.test(t.item?.runtimeMin ?? 0))),
    )
    .filter(
      (t) =>
        f.status.length === 0 ||
        t.kind !== "series" ||
        (t.item?.status !== undefined && f.status.includes(t.item.status)),
    )
    .filter((t) => f.genres.length === 0 || (t.item?.genres ?? []).some((g) => f.genres.includes(g)))
    .filter((t) => f.language === undefined || t.item?.language === f.language)
    .filter((t) => !f.missing || (t.episodes !== undefined && t.episodes.owned < t.episodes.aired))
    .filter(
      (t) => !f.complete || (t.episodes !== undefined && t.episodes.aired > 0 && t.episodes.owned >= t.episodes.aired),
    )
    .filter((t) => !f.fresh || freshEpisode(t))
    .filter((t) => !f.unreleased || unreleased(t))
    .filter((t) => !f.unrated || (t.item?.ratings?.imdb === undefined && t.item?.ratings?.rottenTomatoes === undefined))
    .filter((t) => !f.extras || (t.extras ?? 0) > 0)
    .filter(
      (t) =>
        f.resolution.length === 0 || (t.media?.resolution !== undefined && f.resolution.includes(t.media.resolution)),
    )
    .filter((t) => !f.hdr || t.media?.hdr === true)
    .filter((t) => !f.dolby || t.media?.dolby === true)
    .filter((t) => !f.playable || playable(t.media))
    .filter((t) => !f.embeddedSubs || t.media?.subs === "embedded")
    .filter((t) => {
      const m = t.media;
      return (
        f.size === undefined || (m !== undefined && SIZES.some((s) => s.id === f.size && s.test(m.sizeBytes / 1e9)))
      );
    })
    .filter((t) => !needle || t.title.toLowerCase().includes(needle) || String(t.year ?? "").includes(needle))
    .toSorted(compare[sort]);
};

// Failures the user has not opened Activity since. Acknowledgement is the
// highest failed download id seen, kept in localStorage; the rows stay in Recent.
const SEEN = "skoop.failuresSeen";
export const seenFailures = () => Number(localStorage.getItem(SEEN) ?? 0);
export const markFailuresSeen = (downloads: DownloadRow[]) => {
  const top = Math.max(0, ...downloads.filter(isFailure).map((j) => j.id));
  if (top > seenFailures()) localStorage.setItem(SEEN, String(top));
  return top;
};
export const unseenFailures = (downloads: DownloadRow[], seen: number, h: Hidden) =>
  downloads.filter((j) => isFailure(j) && j.id > seen && !hidden(j, h.downloads, h));

// What the user has cleared from Activity: rows one at a time by id, or
// everything settled up to a moment. A local choice about what to look at,
// not a deletion: the title's own history and the CLI still list them.
export type Hidden = { downloads: ReadonlySet<number>; runs: ReadonlySet<number>; before: number };
export const hidden = (x: { id: number; updatedAt: string }, ids: ReadonlySet<number>, h: Hidden) =>
  ids.has(x.id) || utc(x.updatedAt) <= h.before;
export const NONE_HIDDEN: Hidden = { downloads: new Set(), runs: new Set(), before: 0 };

const KEYS = { downloads: "skoop.dismissed", runs: "skoop.dismissedRuns", before: "skoop.clearedAt" };
const readIds = (key: string): ReadonlySet<number> => {
  const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
  return new Set(Array.isArray(raw) ? raw.filter((x): x is number => typeof x === "number") : []);
};
const read = (): Hidden => {
  try {
    return {
      downloads: readIds(KEYS.downloads),
      runs: readIds(KEYS.runs),
      before: Number(localStorage.getItem(KEYS.before)) || 0,
    };
  } catch {
    return NONE_HIDDEN;
  }
};
let state = read();
const watchers = new Set<() => void>();
const set = (next: Hidden) => {
  state = next;
  localStorage.setItem(KEYS.downloads, JSON.stringify([...next.downloads]));
  localStorage.setItem(KEYS.runs, JSON.stringify([...next.runs]));
  localStorage.setItem(KEYS.before, String(next.before));
  for (const w of watchers) w();
};
export const dismiss = (ids: number[]) => set({ ...state, downloads: new Set([...state.downloads, ...ids]) });
export const dismissRuns = (ids: number[]) => set({ ...state, runs: new Set([...state.runs, ...ids]) });
// The line is the newest row shown, in server time, so clock skew cannot
// leave a row behind. Ids below the line are redundant once it moves.
export const clearActivity = (upTo: string) => set({ downloads: new Set(), runs: new Set(), before: utc(upTo) });
export const useHidden = () =>
  useSyncExternalStore(
    (cb) => {
      watchers.add(cb);
      return () => watchers.delete(cb);
    },
    () => state,
  );

export const counts = (titles: Title[]) => ({
  downloading: titles.flatMap((t) => t.downloads).filter((j) => j.state === "downloading").length,
  seeding: titles.flatMap((t) => t.downloads).filter((j) => j.state === "imported").length,
  indexingFailed: titles.flatMap((t) => t.indexing).filter((x) => x.state === "failed").length,
});

// "2008–2013" for a show that ended, "2008–" while it runs; a bare year otherwise.
export const years = (item: Pick<MediaItem, "kind" | "year" | "status">, lastAired?: string) => {
  if (item.year === undefined || item.kind !== "series") return item.year;
  if (item.status === "continuing") return `${item.year}–`;
  const end = lastAired?.slice(0, 4);
  return item.status === "ended" && end && Number(end) !== item.year ? `${item.year}–${end}` : item.year;
};

// ISO date of the newest episode a show has aired, for the end of its year range.
export const lastAired = (detail: Pick<ItemDetail, "seasons"> | undefined) =>
  detail?.seasons
    .flatMap((s) => s.episodes)
    .flatMap((e) => e.aired ?? [])
    .toSorted()
    .at(-1);

// "1h 48m", "48m", "2h". Intl.DurationFormat is Baseline 2025; older browsers get the English shape.
export const duration = (d: { hours?: number; minutes?: number; seconds?: number }) =>
  typeof Intl.DurationFormat === "function"
    ? new Intl.DurationFormat(getLocale(), { style: "narrow" }).format(d)
    : [d.hours ? `${d.hours}h` : "", d.minutes ? `${d.minutes}m` : "", d.seconds ? `${d.seconds}s` : ""]
        .filter(Boolean)
        .join(" ");
export const runtime = (min: number | undefined) =>
  min === undefined
    ? undefined
    : min === 0
      ? duration({ minutes: 0 })
      : duration({ hours: Math.floor(min / 60), minutes: min % 60 });

const unit = (u: string) =>
  new Intl.NumberFormat(getLocale(), { style: "unit", unit: u, minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const gb = (bytes: number | undefined) => (bytes ? unit("gigabyte").format(bytes / 1e9) : "");
export const mbs = (bps: number | undefined) => (bps ? unit("megabyte-per-second").format(bps / 1e6) : "");
export const list = (xs: string[]) => new Intl.ListFormat(getLocale(), { type: "unit" }).format(xs);
export const percent = (ratio: number) => new Intl.NumberFormat(getLocale(), { style: "percent" }).format(ratio);
// "40s", "12m", "2h 20m": a time left, coarse on purpose.
export const left = (s: number) => {
  if (s < 90) return duration({ seconds: Math.round(s) });
  const m = Math.round(s / 60);
  if (m < 60) return duration({ minutes: m });
  return duration({ hours: Math.floor(m / 60), minutes: m % 60 });
};
export const eta = (j: DownloadRow) => {
  const t = j.torrent;
  if (!t?.rateDown || !t.sizeBytes) return "";
  return left(((1 - t.progress) * t.sizeBytes) / t.rateDown);
};
export const ago = (ts: string, now = Date.now()) => {
  const s = Math.max(0, (now - utc(ts)) / 1000);
  const rtf = new Intl.RelativeTimeFormat(getLocale(), { numeric: "auto", style: "narrow" });
  if (s < 60) return rtf.format(0, "second");
  if (s < 3600) return rtf.format(-Math.floor(s / 60), "minute");
  if (s < DAY / 1000) return rtf.format(-Math.floor(s / 3600), "hour");
  return rtf.format(-Math.floor(s / 86400), "day");
};

// ffprobe reports ISO 639-2 bibliographic codes, which Intl does not know;
// the terminology ones it does are the same for every other language.
const B_CODES: Record<string, string> = {
  fre: "fr",
  ger: "de",
  dut: "nl",
  chi: "zh",
  gre: "el",
  rum: "ro",
  cze: "cs",
  may: "ms",
  ice: "is",
  mac: "mk",
  per: "fa",
  alb: "sq",
  arm: "hy",
  baq: "eu",
  bur: "my",
  geo: "ka",
  slo: "sk",
  tib: "bo",
  wel: "cy",
};
const names =
  typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(undefined, { type: "language", fallback: "none" })
    : undefined;
// ISO 639-1 for whatever a track or the browser says ("eng", "fre", "en-US").
export const langCode = (code: string | undefined) => {
  if (!code || code === "und") return undefined;
  try {
    return new Intl.Locale(B_CODES[code] ?? code).language;
  } catch {
    return code.toLowerCase().slice(0, 2);
  }
};

// ISO 639-1, in order; only those this browser can name are offered.
export const ISO_639_1 =
  "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu"
    .split(" ")
    .filter((c) => names?.of(c) !== undefined);

export const browserLanguages = (): string[] => [
  ...new Set(navigator.languages.map(langCode).filter((x): x is string => x !== undefined)),
];

// The viewer's subtitle languages: their choice, else the browser's, else
// what the daemon fetches.
export const subtitleLanguages = (prefs: string[] | undefined, server: string[] | undefined): string[] => {
  const mine = prefs ?? browserLanguages();
  return [...new Set(mine.length ? mine : (server ?? []))];
};

export const language = (code: string | undefined) => {
  if (!code || code === "und") return undefined;
  try {
    return names?.of(B_CODES[code] ?? code) ?? code;
  } catch {
    return code;
  }
};

// Deterministic two-hue gradient per title, for posters that never arrive.
export const hues = (id: string) => {
  const n = [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return [n % 360, (n * 7 + 40) % 360];
};
