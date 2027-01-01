import type { CardTitle, RatingSource, WatchState } from "@skoop/contract";
import { isFailure } from "@/activity/dismissed";
import {
  type CardStatus,
  cardStatus,
  indexingFailed,
  isActive,
  partwayMark,
  playKey,
  targetKey,
  type Title,
  today,
} from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { onPoster } from "@/shared/Marks";
import { left, list, mbs, percent, runtime, ownTitle, shortKey, years } from "@/shared/format";

type Art = { poster?: string; item?: { thumb?: string; backdrop?: string } };
// A card or list row is small and landscape, so the thumb leads; a hero leads with the backdrop.
export const artOf = (t: Art, lead: "thumb" | "backdrop" = "thumb") =>
  (lead === "thumb" ? (t.item?.thumb ?? t.item?.backdrop) : (t.item?.backdrop ?? t.item?.thumb)) ?? t.poster;

type Meta = Pick<Title, "kind" | "year" | "episodes"> & {
  item?: Pick<CardTitle, "kind" | "year" | "status" | "runtimeMin">;
};
// The line under a title's name wherever it is listed; the caller joins the parts with " · ".
export const metaOf = (t: Meta): string[] =>
  (t.kind === "movie"
    ? [t.year, runtime(t.item?.runtimeMin)]
    : [years(t.item ?? t, t.episodes?.latestAired), t.episodes?.seasons && msg.n_seasons({ count: t.episodes.seasons })]
  ).flatMap((x) => (x ? [String(x)] : []));

// What a download nobody is sharing says, wherever it is shown.
export const stalledWords = msg.waiting_for_peers;

const HOLD: Record<NonNullable<Extract<CardStatus, { kind: "download" }>["hold"]>, () => string> = {
  drive: msg.drive_gone,
  metadata: msg.fetching_metadata,
  paused: msg.paused,
  stalled: stalledWords,
};
// The status bar's two lines: what is coming, then how far along it is.
const statusLines = (p: CardStatus) =>
  p.kind === "download"
    ? [
        p.what,
        (p.hold === "metadata"
          ? [HOLD.metadata()]
          : [
              percent(p.ratio),
              p.hold ? HOLD[p.hold]() : mbs(p.rate),
              !p.hold && p.left !== undefined ? msg.time_left({ time: left(p.left) }) : "",
            ]
        )
          .filter(Boolean)
          .join(" · "),
      ]
    : [
        msg.preparing_for_playback_progress(),
        [p.ratio === undefined ? "" : percent(p.ratio), p.count > 1 ? msg.files_count({ count: p.count }) : ""]
          .filter(Boolean)
          .join(" · "),
      ];

// Episodes of the downloading season packs: how many of them can play already.
export const readyOf = (t: Title) => {
  const files = t.downloads
    .filter((j) => j.state === "downloading")
    .flatMap((j) => j.torrent?.files ?? [])
    .filter((f) => f.key !== undefined);
  return files.length > 1
    ? { done: files.filter((f) => f.bytes > 0 && f.doneBytes >= f.bytes).length, count: files.length }
    : undefined;
};

export type Tag = { tone: "glass" | "quiet"; text: string };

type Options = {
  // In the Continue watching row, which the menu can take the title off.
  resume: boolean;
  // Asked for, and no download yet.
  starting?: boolean;
  // The built-in player is preferred, so the card offers Play.
  direct: boolean;
  // Rating sources the user shows; unset = all.
  ratings: RatingSource[] | undefined;
  episodeTitle: string | undefined;
};

// Everything a title card shows, worked out from the title and this user's watch state.
export const cardView = (t: Title, watch: WatchState | undefined, o: Options) => {
  const target = targetKey(t, watch);
  const key = o.direct ? playKey(t, watch) : undefined;
  const mark = partwayMark(t, watch, key);
  const row = watch?.rows.find((r) => r.imdbId === t.imdbId && r.key === target);
  // In the grid a show's menu marks the whole series; only Continue watching
  // stands for one episode. With something watched and nothing offered next,
  // the user is through everything on disk.
  const series = t.kind === "series" && !o.resume;
  const anyWatched = watch?.rows.some((r) => r.imdbId === t.imdbId && r.watched) ?? false;
  const seriesDone = anyWatched && watch?.next[t.imdbId] === undefined;
  const p = cardStatus(t);
  const seeding = t.downloads.filter((j) => j.state === "imported").length;
  const failed = t.downloads.filter(isFailure);
  const following = t.follows.find((f) => f.state === "active");
  const waiting = following?.releasableAt && following.releasableAt > today();
  const stalled = p?.kind === "download" && p.hold === "stalled";
  const ready = readyOf(t);
  // A download is told by the line along the art and the words under the title.
  const download = p?.kind === "download" ? p : undefined;
  const tag: Tag | undefined = o.resume
    ? undefined
    : failed.length > 0 || indexingFailed(t)
      ? { tone: "quiet", text: msg.state_failed() }
      : p?.kind === "indexing"
        ? { tone: "quiet", text: msg.preparing() }
        : undefined;
  const fetching = o.starting
    ? [msg.state_starting()]
    : download?.hold
      ? [HOLD[download.hold]()]
      : ready
        ? [msg.foundation_ready_of(ready)]
        : download
          ? [msg.state_downloading(), percent(download.ratio)]
          : undefined;
  const state = p
    ? list([p.kind === "download" ? msg.state_downloading() : "", ...statusLines(p)].filter(Boolean))
    : seeding
      ? msg.state_in_library_seeding()
      : t.onDisk
        ? msg.state_in_library()
        : following
          ? waiting
            ? msg.auto_download_from({ date: following.releasableAt ?? "" })
            : msg.auto_download_on()
          : "";
  const meta =
    o.resume && t.kind === "series"
      ? [target && shortKey(target), ownTitle(o.episodeTitle)].flatMap((x) => x ?? [])
      : !o.resume && fetching
        ? fetching
        : metaOf(t);
  const year = t.year === undefined || meta.some((x) => x.includes(String(t.year))) ? "" : String(t.year);
  return {
    target,
    key,
    mark,
    // How far along the line on the art is: the file being watched, else the download.
    progress: mark?.duration
      ? mark.position / mark.duration
      : download?.hold === "metadata"
        ? undefined
        : download?.ratio,
    row,
    series,
    anyWatched,
    seriesDone,
    what: key === undefined || key === "movie" ? t.title : msg.key_of_title({ key: shortKey(key), title: t.title }),
    incoming: !t.onDisk && t.downloads.some(isActive),
    watched: series ? seriesDone : row?.watched === true,
    stalled,
    tag,
    // What a screen reader hears after the caption, which says the rest.
    extra: list(
      [
        year,
        t.kind === "series" ? msg.series() : msg.movie(),
        state,
        mark?.duration ? msg.percent_watched({ percent: percent(mark.position / mark.duration) }) : "",
        failed.length ? msg.n_failed({ count: failed.length }) : "",
      ].filter(Boolean),
    ),
    imdb: onPoster(o.ratings, t.item?.ratings).includes("imdb") ? t.item?.ratings?.imdb : undefined,
    meta,
  };
};
