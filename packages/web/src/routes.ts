import {
  type Filters,
  isDecade,
  isResolution,
  isRuntime,
  isShowStatus,
  isSize,
  isSort,
  isWatch,
  NO_FILTERS,
  type Sort,
  type Tab,
} from "@/library/filters";

export type LibraryState = { tab: Tab; f: Filters; sort: Sort; q: string };

const TABS: Tab[] = ["all", "movie", "series"];
const TAB_PATH: Record<Tab, string> = { all: "/library", movie: "/movies", series: "/series" };

// The shelf a path shows; Home is not one.
export const tabOf = (path: string): Tab | undefined => TABS.find((t) => TAB_PATH[t] === path);

const year = (v: string | null) => {
  const n = Number(v);
  return v !== null && Number.isInteger(n) && n >= 1880 && n <= 2100 ? n : undefined;
};
const score = (v: string | null, max: number) => {
  const n = Number(v);
  return v !== null && Number.isFinite(n) && n > 0 && n <= max ? n : undefined;
};

const size = (v: string | null) => (isSize(v) ? v : undefined);
const watch = (v: string | null) => (isWatch(v) ? v : undefined);

export const parseLibrary = (path: string, search: string): LibraryState => {
  const p = new URLSearchParams(search);
  const sort = p.get("sort");
  return {
    tab: tabOf(path) ?? "all",
    f: {
      active: p.has("active"),
      following: p.has("following"),
      noSubs: p.has("nosubs"),
      years: { from: year(p.get("from")), to: year(p.get("to")) },
      imdb: score(p.get("imdb"), 10),
      rt: score(p.get("rt"), 100),
      runtime: p.getAll("runtime").filter(isRuntime),
      genres: p.getAll("genre"),
      noGenres: p.getAll("nogenre"),
      decades: p.getAll("decade").filter(isDecade),
      cast: p.get("cast") || undefined,
      director: p.get("director") || undefined,
      watch: watch(p.get("watch")),
      language: p.get("lang") ?? undefined,
      status: p.getAll("status").filter(isShowStatus),
      missing: p.has("missing"),
      complete: p.has("complete"),
      fresh: p.has("fresh"),
      unreleased: p.has("unreleased"),
      unrated: p.has("unrated"),
      extras: p.has("extras"),
      resolution: p.getAll("res").filter(isResolution),
      hdr: p.has("hdr"),
      dolby: p.has("dolby"),
      playable: p.has("playable"),
      embeddedSubs: p.has("embeddedsubs"),
      size: size(p.get("size")),
    },
    sort: isSort(sort) ? sort : "title",
    q: p.get("q") ?? "",
  };
};

export const libraryPath = ({ tab, f, sort, q }: LibraryState) => {
  const p = new URLSearchParams();
  if (sort !== "title") p.set("sort", sort);
  if (q) p.set("q", q);
  if (f.active) p.set("active", "1");
  if (f.following) p.set("following", "1");
  if (f.noSubs) p.set("nosubs", "1");
  if (f.years.from !== undefined) p.set("from", String(f.years.from));
  if (f.years.to !== undefined) p.set("to", String(f.years.to));
  if (f.imdb !== undefined) p.set("imdb", String(f.imdb));
  if (f.rt !== undefined) p.set("rt", String(f.rt));
  for (const r of f.runtime) p.append("runtime", r);
  for (const g of f.genres) p.append("genre", g);
  for (const g of f.noGenres) p.append("nogenre", g);
  for (const d of f.decades) p.append("decade", d);
  if (f.cast) p.set("cast", f.cast);
  if (f.director) p.set("director", f.director);
  if (f.watch) p.set("watch", f.watch);
  if (f.language) p.set("lang", f.language);
  for (const s of f.status) p.append("status", s);
  for (const k of [
    "missing",
    "complete",
    "fresh",
    "unreleased",
    "unrated",
    "extras",
    "hdr",
    "dolby",
    "playable",
  ] as const)
    if (f[k]) p.set(k, "1");
  if (f.embeddedSubs) p.set("embeddedsubs", "1");
  for (const r of f.resolution) p.append("res", r);
  if (f.size) p.set("size", f.size);
  const s = p.toString();
  return TAB_PATH[tab] + (s ? `?${s}` : "");
};

export const HOME = "/";
export const LIBRARY = libraryPath({ tab: "all", f: NO_FILTERS, sort: "title", q: "" });
export const TITLE_ROUTE = "/title/:imdbId";
export const PLAY_ROUTE = "/title/:imdbId/play/:key";
export const titlePath = (imdbId: string) => `/title/${imdbId}`;
// `at` is where to start; absent, the player resumes from the saved
// position, so 0 is the explicit "from the beginning". `on` names a cast device.
// `audio` is a track position, `sub` a track id; null is subtitles off, absent
// leaves each to the player's language preference.
export type PlayOpts = { at?: number; on?: string; audio?: number; sub?: string | null };
export const playPath = (imdbId: string, key: string, o: PlayOpts = {}) => {
  const p = new URLSearchParams();
  if (o.at !== undefined) p.set("t", String(Math.floor(o.at)));
  if (o.on !== undefined) p.set("on", o.on);
  if (o.audio !== undefined) p.set("a", String(o.audio));
  if (o.sub !== undefined) p.set("s", o.sub ?? "");
  const s = p.toString();
  return `${titlePath(imdbId)}/play/${key}${s ? `?${s}` : ""}`;
};
export const ACTIVITY = "/activity";
export const ADD = "/add";
export const ACTIVATE = "/activate";
// Where the daemon sends a third-party client's authorization request to be
// approved (CONSENT_PATH in api/oauth.ts); rendered without the app's tokens.
export const CONSENT = "/consent";
export const SETTINGS = "/settings";
export const ORGANIZE = "/settings/library/organize";
// An owner's first run, a step at a time (settings/Welcome.tsx).
export const WELCOME = "/welcome";
export const WELCOME_ROUTE = "/welcome/:step?";
export const welcomePath = (step: string) => `${WELCOME}/${step}`;
