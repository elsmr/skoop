import type {
  CardTitle,
  DownloadFile,
  DownloadRow,
  EpisodeStats,
  Follow,
  Indexing,
  LibraryRow,
  MediaItem,
  MediaSummary,
  Snapshot,
  SubsSummary,
  WatchState,
} from "@skoop/contract";
import { type Hidden, isRecentFailure } from "@/activity/dismissed";
import { desktop } from "@/player/native";
import { shortKey, SOURCE } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";

// One card. The library is the spine; downloads and follows attach to the title
// they are about, and a title only known from a download or a follow (not yet on
// disk) gets a card too, so what is coming sits next to what is here.
export type Title = {
  imdbId: string;
  kind: MediaItem["kind"];
  title: string;
  year?: number;
  poster?: string;
  item?: CardTitle;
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

// Whether every video codec of the title's files plays here: any does in the
// desktop app, whose mpv the webview's own answer says nothing about.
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
  m.files > 0 &&
  (desktop() !== undefined ||
    (m.video.length > 0 &&
      m.video.every(
        (c) => tester !== undefined && VIDEO_MIME[c] !== undefined && tester.canPlayType(VIDEO_MIME[c]) !== "",
      )));
// The file the card stands for: the movie, or where this user left off in
// the show, else the first episode on disk. A tagged folder can be empty.
export const targetKey = (t: Title, watch?: WatchState) =>
  !t.onDisk || t.media?.files === 0
    ? undefined
    : t.kind === "movie"
      ? "movie"
      : (watch?.next[t.imdbId] ?? t.episodes?.firstOwned);
// The file the card's Play opens, unless this browser is known not to play it:
// the daemon's scan can take a while to reach a title after it starts.
export const playKey = (t: Title, watch?: WatchState) =>
  t.media === undefined || playable(t.media) ? targetKey(t, watch) : undefined;
// This user's partway row for the file the card would play.
export const partwayMark = (t: Title, watch: WatchState | undefined, key: string | undefined) =>
  watch?.rows.find((r) => r.imdbId === t.imdbId && r.key === key && !r.watched && r.position > 0);
// Continue watching, in the order the daemon worked out.
export const continueWatching = (titles: readonly Title[], watch: WatchState | undefined): Title[] => {
  const byId = new Map(titles.map((t) => [t.imdbId, t]));
  return (watch?.resume ?? []).flatMap((id) => byId.get(id) ?? []);
};
export const freshEpisode = (t: Title, now = Date.now()) =>
  t.episodes?.latestAired !== undefined && now - new Date(t.episodes.latestAired).getTime() < 7 * DAY;
// ISO date, UTC: what the API's releasableAt/aired compare against.
export const today = () => new Date().toISOString().slice(0, 10);

export const unreleased = (t: Title, day = today()) =>
  !t.onDisk && t.follows.some((f) => f.releasableAt !== null && f.releasableAt !== undefined && f.releasableAt > day);
// Subtitles are "missing" when the enricher gave up or is still looking for at least one file.
export const missingSubs = (t: Title) => t.subs !== undefined && t.subs.pending + t.subs.failed > 0;

const ACTIVE = new Set(["downloading", "imported"]);
export const isActive = (j: Pick<DownloadRow, "state">) => ACTIVE.has(j.state);
const DAY = 86_400_000;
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
  const attach = (imdbId: string, item: CardTitle | undefined, kind: MediaItem["kind"]) => {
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

// What the card's status bar says: what is on its way and how far along, else
// files being indexed. Indexing has a ratio only while the slow path runs;
// queued or on the fast path it is indeterminate. A download counts as stalled
// only once nothing has arrived for STALL_MS, so a pause between bursts does not.
export type CardStatus =
  | {
      kind: "download";
      what: string;
      ratio: number;
      rate: number;
      // Seconds to go at the current rate.
      left?: number;
      hold?: "drive" | "metadata" | "paused" | "stalled";
    }
  | { kind: "indexing"; ratio?: number; count: number };
const STALL_MS = 120_000;
const fileDone = (f: DownloadFile) => f.bytes > 0 && f.doneBytes >= f.bytes;
const coming = (j: DownloadRow) => {
  if (j.episodeKey === null)
    return (
      [j.quality.resolution, j.quality.source && SOURCE[j.quality.source]].filter(Boolean).join(" ") || msg.movie()
    );
  const season = /^S(\d+)$/.exec(j.episodeKey)?.[1];
  if (season === undefined) return shortKey(j.episodeKey);
  const episodes = (j.torrent?.files ?? []).filter((f) => f.key !== undefined);
  return episodes.length
    ? msg.season_n_ready_of({
        n: Number(season),
        done: episodes.filter(fileDone).length,
        count: episodes.length,
      })
    : msg.season_n({ n: Number(season) });
};
// Two episode keys or seasons still fit on a card; more is a count.
const comingAll = (dl: DownloadRow[]) =>
  dl.length === 1 && dl[0]
    ? coming(dl[0])
    : dl.length === 2 && dl.every((j) => j.episodeKey !== null)
      ? dl
          .flatMap((j) => j.episodeKey ?? [])
          .toSorted((a, b) => a.localeCompare(b))
          .map(shortKey)
          .join(" + ")
      : msg.n_downloads({ count: dl.length });
export const cardStatus = (t: Title, now = Date.now()): CardStatus | undefined => {
  const dl = t.downloads.filter((j) => j.state === "downloading");
  if (dl.length > 0) {
    const sizes = dl.map((j) => j.torrent?.sizeBytes ?? 0);
    const total = sizes.reduce((a, b) => a + b, 0);
    const known = sizes.every((b) => b > 0);
    const done = dl.reduce((acc, j, i) => acc + (j.torrent?.progress ?? 0) * (sizes[i] ?? 0), 0);
    const ratio = known ? done / total : dl.reduce((acc, j) => acc + (j.torrent?.progress ?? 0), 0) / dl.length;
    const rate = dl.reduce((acc, j) => acc + (j.torrent?.rateDown ?? 0), 0);
    const quiet = Math.min(...dl.map((j) => now - Date.parse(j.progressAt ?? j.createdAt)));
    return {
      kind: "download",
      what: comingAll(dl),
      ratio,
      rate,
      left: known && rate > 0 ? (total - done) / rate : undefined,
      hold: dl.every((j) => j.torrent?.driveGone)
        ? "drive"
        : dl.every((j) => j.torrent?.queued)
          ? "metadata"
          : dl.every((j) => j.torrent?.paused)
            ? "paused"
            : rate === 0 && quiet > STALL_MS
              ? "stalled"
              : undefined,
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

export const isFollowing = (t: Title) => t.follows.some((f) => f.state !== "done");

export const counts = (titles: Title[]) => ({
  downloading: titles.flatMap((t) => t.downloads).filter((j) => j.state === "downloading").length,
  seeding: titles.flatMap((t) => t.downloads).filter((j) => j.state === "imported").length,
  indexingFailed: titles.flatMap((t) => t.indexing).filter((x) => x.state === "failed").length,
});

// Deterministic two-hue gradient per title, for posters that never arrive.
export const hues = (id: string) => {
  const n = [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return [n % 360, (n * 7 + 40) % 360];
};
