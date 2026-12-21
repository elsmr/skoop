import { m as msg } from "@/paraglide/messages";
import { type Filters, RESOLUTIONS, type Runtime, RUNTIMES, SIZES, type Tab, type Watch } from "@/library/filters";
import { language } from "@/shared/languages";

// The filter sentence and the chips, from the filters alone.

export const WATCH_WORD: Record<Watch, () => string> = {
  unwatched: msg.shelf_watch_unwatched,
  progress: msg.shelf_watch_progress,
  watched: msg.shelf_watch_watched,
};
export const noun = (tab: Tab, count: number) =>
  ({ movie: msg.shelf_noun_movie, series: msg.shelf_noun_series, all: msg.shelf_noun_all })[tab]({ count });
const LENGTH_WORD: Record<Runtime, () => string> = {
  short: msg.shelf_len_short,
  medium: msg.shelf_len_medium,
  long: msg.shelf_len_long,
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const and = (xs: string[]) => xs.join(` ${msg.shelf_and()} `);
const or = (xs: string[]) => xs.join(` ${msg.or()} `);

const yearWords = ({ from, to }: Filters["years"]) =>
  from !== undefined && to !== undefined
    ? msg.shelf_years_between({ from, to })
    : from !== undefined
      ? msg.shelf_years_since({ from })
      : to !== undefined
        ? msg.shelf_years_until({ to })
        : undefined;

export const stateWords = (f: Filters): string =>
  f.active ? msg.shelf_state_downloading() : f.following ? msg.shelf_state_following() : msg.shelf_anywhere();

// The quieter filters, said in the sentence only once set.
export const extraWords = (f: Filters) =>
  [
    f.cast && msg.shelf_with({ name: f.cast }),
    f.director && msg.shelf_by({ name: f.director }),
    f.imdb !== undefined && msg.shelf_rated({ min: f.imdb }),
    f.rt !== undefined && msg.shelf_rt({ min: f.rt }),
    f.language && msg.shelf_in_language({ language: language(f.language) ?? f.language }),
    ...f.runtime.map((r) => LENGTH_WORD[r]()),
  ].filter((x) => typeof x === "string");

// One applied value. `more` is one the More filters sheet sets.
export type Chip = { key: string; label: string; more: boolean; without: { f: Filters; q: string } };

export const chips = (f: Filters, q: string): Chip[] => {
  const chip = (key: string, label: string, more: boolean, patch: Partial<Filters>): Chip => ({
    key,
    label,
    more,
    without: { f: { ...f, ...patch }, q },
  });
  const flag = (k: keyof Filters & keyof typeof FLAG_LABEL) =>
    f[k] ? [chip(k, FLAG_LABEL[k](), true, { [k]: false })] : [];
  const years = yearWords(f.years);
  return [
    ...(f.watch ? [chip("watch", WATCH_WORD[f.watch](), false, { watch: undefined })] : []),
    ...f.genres.map((g) => chip(`genre:${g}`, g, false, { genres: f.genres.filter((x) => x !== g) })),
    ...f.noGenres.map((g) =>
      chip(`nogenre:${g}`, msg.shelf_not({ genre: g }), false, { noGenres: f.noGenres.filter((x) => x !== g) }),
    ),
    ...f.decades.map((d) => chip(`decade:${d}`, d, false, { decades: f.decades.filter((x) => x !== d) })),
    ...(years ? [chip("years", years, false, { years: {} })] : []),
    ...(f.active ? [chip("active", msg.shelf_state_downloading(), false, { active: false })] : []),
    ...(f.following ? [chip("following", msg.shelf_state_following(), false, { following: false })] : []),
    ...(q ? [{ key: "q", label: msg.shelf_quoted({ q }), more: false, without: { f, q: "" } }] : []),
    ...(f.cast ? [chip("cast", msg.shelf_with({ name: f.cast }), true, { cast: undefined })] : []),
    ...(f.director ? [chip("director", msg.shelf_by({ name: f.director }), true, { director: undefined })] : []),
    ...(f.imdb !== undefined ? [chip("imdb", msg.imdb_min({ min: f.imdb }), true, { imdb: undefined })] : []),
    ...(f.rt !== undefined ? [chip("rt", msg.rt_min({ min: f.rt }), true, { rt: undefined })] : []),
    ...(f.language ? [chip("lang", language(f.language) ?? f.language, true, { language: undefined })] : []),
    ...f.runtime.map((r) =>
      chip(`runtime:${r}`, RUNTIMES.find((x) => x.id === r)?.label() ?? r, true, {
        runtime: f.runtime.filter((x) => x !== r),
      }),
    ),
    ...f.resolution.map((r) =>
      chip(`res:${r}`, RESOLUTIONS.find((x) => x.id === r)?.label ?? r, true, {
        resolution: f.resolution.filter((x) => x !== r),
      }),
    ),
    ...flag("hdr"),
    ...flag("dolby"),
    ...flag("playable"),
    ...flag("noSubs"),
    ...flag("embeddedSubs"),
    ...(f.size ? [chip("size", SIZES.find((s) => s.id === f.size)?.label() ?? f.size, true, { size: undefined })] : []),
    ...f.status.map((s) =>
      chip(`status:${s}`, s === "continuing" ? msg.still_running() : msg.ended(), true, {
        status: f.status.filter((x) => x !== s),
      }),
    ),
    ...flag("missing"),
    ...flag("complete"),
    ...flag("fresh"),
    ...flag("unreleased"),
    ...flag("unrated"),
    ...flag("extras"),
  ];
};
const FLAG_LABEL = {
  hdr: () => "HDR",
  dolby: msg.dolby_dts_audio,
  playable: msg.plays_in_this_browser,
  noSubs: msg.missing_subtitles,
  embeddedSubs: msg.subtitles_only_inside_file,
  missing: msg.missing_episodes,
  complete: msg.complete,
  fresh: msg.new_episode_this_week,
  unreleased: msg.not_out_yet_short,
  unrated: msg.unrated,
  extras: msg.has_extras,
} satisfies Partial<Record<keyof Filters, () => string>>;

// A word of the heading and the facet it opens; `sep` goes before it.
export type Part = { facet: "watch" | "genre" | "kind" | "more" | "time" | "state" | "q"; text: string; sep: string };

// More filters' values the sentence has words for; the rest are listed by their chip label.
const WORDED = /^(cast|director|imdb|rt|lang|runtime:)/;

// A filtered shelf's h1. Nothing filtered, no parts: the shelf's own title stands.
export const heading = (tab: Tab, f: Filters, q: string): Part[] => {
  const applied = chips(f, q);
  if (applied.length === 0) return [];
  const part = (facet: Part["facet"], text: string, sep = " "): Part => ({ facet, text, sep });
  const time = f.decades.length
    ? `${msg.shelf_from()} ${msg.shelf_the_decades({ decades: or(f.decades) })}`
    : yearWords(f.years);
  const parts = [
    f.watch && part("watch", WATCH_WORD[f.watch]()),
    f.genres.length > 0 && part("genre", and(f.genres)),
    part("kind", noun(tab, 2)),
    f.noGenres.length > 0 && part("genre", msg.shelf_without({ not: or(f.noGenres) })),
    ...extraWords(f).map((w) => part("more", w)),
    time && part("time", time),
    (f.active || f.following) && part("state", stateWords(f), ", "),
    ...applied.filter((c) => c.more && !WORDED.test(c.key)).map((c) => part("more", c.label, ", ")),
    q && part("q", msg.shelf_matching({ q })),
  ].filter((p): p is Part => typeof p === "object");
  return parts.map((p, i) => (i === 0 ? { ...p, sep: "", text: cap(p.text) } : p));
};
export const headingText = (parts: Part[]) => parts.map((p) => p.sep + p.text).join("");

const SHELF_TITLE: Record<Tab, () => string> = { movie: msg.movies, series: msg.series, all: msg.library };
export const shelfTitle = (tab: Tab) => SHELF_TITLE[tab]();

// A saved shelf is named for what it holds, and never twice the same.
export const shelfName = (tab: Tab, applied: Chip[], taken: string[]) => {
  const base = [shelfTitle(tab), ...applied.map((c) => c.label)].join(" · ");
  const name = (i: number) => (i === 1 ? base : `${base} (${i})`);
  return name(Array.from({ length: taken.length + 1 }, (_, i) => i + 1).find((i) => !taken.includes(name(i))) ?? 1);
};
