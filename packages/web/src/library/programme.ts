import type { WatchState } from "@skoop/contract";
import { NO_FILTERS, view } from "@/library/filters";
import {
  cardStatus,
  continueWatching,
  freshEpisode,
  isFollowing,
  partwayMark,
  targetKey,
  type Title,
} from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import type { SavedShelf } from "@/prefs";
import { libraryPath, parseLibrary } from "@/routes";
import { ago, episodeInWords, percent } from "@/shared/format";

// Home as a programme: at most one spotlight, then rows. Every generated row is
// a plain filter over the library, so it never goes stale.

export type Spotlight = { t: Title; reason: "new" | "resume" | "fresh" };
export type Section =
  | { kind: "row"; id: string; title: string; more?: string; items: Title[]; resume?: boolean }
  | { kind: "genres"; genres: { name: string; count: number; href: string }[] };

// Recently added and Top rated are a taste; the others show enough to scroll, with See all for the rest.
const TASTE = 7;
const ROW_MAX = 20;
const TOP_IMDB = 7.5;
const SHORT_MIN = 120;

const shelf = (tab: "all" | "movie" | "series", f = NO_FILTERS, sort: "title" | "added" | "imdb" = "title") =>
  libraryPath({ tab, f, sort, q: "" });
const byAdded = (a: Title, b: Title) => (b.addedAt ?? "").localeCompare(a.addedAt ?? "");
const imdb = (t: Title) => t.item?.ratings?.imdb ?? 0;
const downloading = (t: Title) => t.downloads.some((j) => j.state === "downloading");
// On disk and nothing left to fetch or prepare: what can be watched tonight.
const ready = (t: Title, now: number) => t.onDisk && cardStatus(t, now) === undefined;
const hasGenre = (t: Title, gs: string[]) => (t.item?.genres ?? []).some((g) => gs.includes(g));

// A followed show with an episode out this week that the user has not
// finished, unless they took it off Continue watching after it aired.
const newEpisode = (t: Title, w: WatchState | undefined, now: number) => {
  const aired = t.episodes?.latestAired;
  const hidden = w?.hidden[t.imdbId];
  const watchedAny = w?.rows.some((r) => r.imdbId === t.imdbId && r.watched) ?? false;
  const done = watchedAny && w?.next[t.imdbId] === undefined;
  return (
    t.kind === "series" &&
    t.onDisk &&
    isFollowing(t) &&
    freshEpisode(t, now) &&
    !done &&
    !(aired !== undefined && hidden !== undefined && Date.parse(hidden) > Date.parse(aired))
  );
};

// The first of Continue watching; with nothing in progress, the newest episode
// of a followed show, then the newest unwatched title.
const pick = (titles: readonly Title[], w: WatchState | undefined, resumed: Title[], fresh: Title[], now: number) => {
  if (resumed[0]) return { t: resumed[0], reason: "resume" } as const;
  const latest = fresh.toSorted((a, b) =>
    (b.episodes?.latestAired ?? "").localeCompare(a.episodes?.latestAired ?? ""),
  )[0];
  if (latest) return { t: latest, reason: "new" } as const;
  const unwatched = titles
    .filter((t) => ready(t, now) && !(w?.rows.some((r) => r.imdbId === t.imdbId) ?? false))
    .toSorted(byAdded)[0];
  return unwatched ? ({ t: unwatched, reason: "fresh" } as const) : undefined;
};

// Why the spotlight is on this title, naming the episode its Play opens.
export const why = ({ t, reason }: Spotlight, watch: WatchState | undefined, episodeTitle?: string, now?: number) => {
  const key = targetKey(t, watch);
  const episode = key === undefined || key === "movie" ? undefined : episodeInWords(key, episodeTitle);
  const line = () => {
    if (reason === "fresh") {
      const when = ago(t.addedAt ?? "", now);
      return episode ? msg.home_spotlight_fresh_episode({ when, episode }) : msg.home_spotlight_fresh({ when });
    }
    if (reason === "new") {
      const when = ago(t.episodes?.latestAired ?? "", now);
      return episode ? msg.home_spotlight_new_episode({ when, episode }) : msg.home_spotlight_new({ when });
    }
    const mark = partwayMark(t, watch, key);
    if (!mark && episode) return msg.home_spotlight_resume_next({ episode });
    if (!mark?.duration) return episode ? msg.home_spotlight_resume_episode({ episode }) : msg.home_spotlight_resume();
    const at = percent(mark.position / mark.duration);
    return episode
      ? msg.home_spotlight_resume_episode_at({ percent: at, episode })
      : msg.home_spotlight_resume_at({ percent: at });
  };
  // The sentence ends with the title, which can bring its own full stop.
  return line().replace(/([.!?…])\.$/, "$1");
};

export const programme = (
  titles: readonly Title[],
  watch: WatchState | undefined,
  o: { spotlight: boolean; shelves: readonly SavedShelf[]; now?: number },
): { spotlight?: Spotlight; sections: Section[] } => {
  const now = o.now ?? Date.now();
  const resumed = continueWatching(titles, watch);
  const fresh = titles.filter((t) => newEpisode(t, watch, now));
  const spotlight = o.spotlight ? pick(titles, watch, resumed, fresh, now) : undefined;
  const cw = [...resumed, ...fresh.filter((t) => !resumed.includes(t))];

  const getting = titles
    .filter(downloading)
    .map((t) => {
      const s = cardStatus(t, now);
      return { t, stalled: s?.kind === "download" && s.hold === "stalled" };
    })
    .toSorted((a, b) => Number(a.stalled) - Number(b.stalled));

  const recent = titles.filter((t) => t.onDisk && t.addedAt !== undefined).toSorted(byAdded);

  const counts = new Map<string, number>();
  for (const g of titles.flatMap((t) => t.item?.genres ?? [])) counts.set(g, (counts.get(g) ?? 0) + 1);
  const genres = [...counts]
    .toSorted(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([name, count]) => ({ name, count, href: shelf("all", { ...NO_FILTERS, genres: [name] }) }));

  const saved = o.shelves.map((s): Section => {
    const [path = "/", search = ""] = s.path.split("?");
    const l = parseLibrary(path, search);
    return {
      kind: "row",
      id: `shelf:${s.path}`,
      title: s.name,
      more: s.path,
      items: view([...titles], l.tab, l.f, l.sort, l.q).slice(0, ROW_MAX),
    };
  });

  const sections: Section[] = [
    {
      kind: "row",
      id: "continue",
      title: msg.continue_watching(),
      items: cw,
      resume: true,
    },
    {
      kind: "row",
      id: "ready",
      title: msg.home_getting_ready(),
      items: getting.map((g) => g.t),
    },
    {
      kind: "row",
      id: "recent",
      title: msg.recently_added(),
      more: shelf("all", NO_FILTERS, "added"),
      items: recent.slice(0, TASTE),
    },
    ...saved,
    {
      kind: "row",
      id: "top",
      title: msg.home_top_rated(),
      more: shelf("all", NO_FILTERS, "imdb"),
      items: titles
        .filter((t) => t.onDisk && !downloading(t) && imdb(t) >= TOP_IMDB)
        .toSorted((a, b) => imdb(b) - imdb(a))
        .slice(0, TASTE),
    },
    { kind: "genres", genres },
    {
      kind: "row",
      id: "short",
      title: msg.home_short(),
      items: titles
        .filter((t) => t.kind === "movie" && ready(t, now) && (t.item?.runtimeMin ?? Infinity) < SHORT_MIN)
        .toSorted(byAdded)
        .slice(0, ROW_MAX),
    },
    {
      kind: "row",
      id: "mystery",
      title: msg.home_mysteries(),
      more: shelf("all", { ...NO_FILTERS, genres: ["Mystery"] }),
      items: titles
        .filter((t) => hasGenre(t, ["Mystery", "Thriller"]))
        .toSorted(byAdded)
        .slice(0, ROW_MAX),
    },
    ...(["series", "movie"] as const).map((k): Section => ({
      kind: "row",
      id: k,
      title: k === "series" ? msg.series() : msg.movies(),
      more: shelf(k),
      items: titles
        .filter((t) => t.kind === k)
        .toSorted(byAdded)
        .slice(0, ROW_MAX),
    })),
  ];
  return {
    spotlight,
    sections: sections.filter((s) => (s.kind === "genres" ? s.genres.length > 0 : s.items.length > 0)),
  };
};
