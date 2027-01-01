import type { DownloadRow, MediaFile, Snapshot } from "@skoop/contract";
import { type Hidden, hidden, isFailure } from "@/activity/dismissed";
import { artOf, readyOf, stalledWords } from "@/library/card";
import { cardStatus, merge, type Title } from "@/library/model";
import { byAiring, left, percent, shortKey } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";

// The tray speaks per title: a season pack and three single episodes of one
// show are one row. Titles with anything downloading come first; seeding and
// settled downloads are "ready" once nothing of the title is in flight.
export const gettingReady = (snap: Snapshot | undefined, h: Hidden): Title[] =>
  merge(undefined, snap, h)
    .map((t) => ({ ...t, downloads: t.downloads.filter((j) => j.state === "downloading") }))
    .filter((t) => t.downloads.length > 0)
    .toSorted((a, b) => newest(b.downloads) - newest(a.downloads));
const newest = (jobs: DownloadRow[]) => Math.max(...jobs.map((j) => j.id));

export type Ready = { imdbId: string; title: string; art?: string; jobs: DownloadRow[]; at: string };
// Removed or swapped away is neither ready nor news, so it is left out.
export const ready = (snap: Snapshot | undefined, h: Hidden): Ready[] => {
  const jobs = snap?.downloads ?? [];
  const busy = new Set(jobs.filter((j) => j.state === "downloading").map((j) => j.imdbId));
  const settled = jobs.filter(
    (j) =>
      !busy.has(j.imdbId) &&
      (j.state === "imported" || ((j.state === "done" || isFailure(j)) && !hidden(j, h.downloads, h))),
  );
  const ids = [...new Set(settled.map((j) => j.imdbId))];
  return ids
    .map((imdbId) => {
      const mine = settled.filter((j) => j.imdbId === imdbId);
      const item = mine.find((j) => j.item)?.item;
      return {
        imdbId,
        title: item?.title ?? imdbId,
        art: artOf({ poster: item?.poster, item }),
        jobs: mine,
        at:
          mine
            .map((j) => j.updatedAt)
            .toSorted()
            .at(-1) ?? "",
      };
    })
    .toSorted((a, b) => b.at.localeCompare(a.at));
};

// What Play opens while the title downloads: a file arriving that already
// plays first, else where the user left off, else the first on disk.
export const playTarget = (files: MediaFile[], next?: string): { key: string; arriving: boolean } | undefined => {
  const playable = files
    .filter((f) => !f.downloading || f.downloading.ready)
    .toSorted((a, b) => byAiring(a.key, b.key));
  const arriving = playable.find((f) => f.downloading);
  if (arriving) return { key: arriving.key, arriving: true };
  const f = playable.find((x) => x.key === next) ?? playable[0];
  return f && { key: f.key, arriving: false };
};

// One line in plain words; `waiting` greys the row and stills its bar.
export const inFlightWords = (t: Title, playsNow?: string, now = Date.now()) => {
  const s = cardStatus(t, now);
  if (s?.kind !== "download") return { text: "", ratio: 0, waiting: false };
  const episodes = t.kind === "series" ? readyOf(t) : undefined;
  const count = episodes ? msg.tray_episodes_ready(episodes) : msg.tray_downloaded({ percent: percent(s.ratio) });
  const parts =
    s.hold === "drive"
      ? [count, msg.drive_gone()]
      : s.hold === "stalled"
        ? (episodes?.done ?? 0) > 0
          ? [count, msg.tray_waiting_rest()]
          : [stalledWords(), msg.tray_nobody_sharing()]
        : s.hold === "metadata"
          ? [msg.tray_finding()]
          : s.hold === "paused"
            ? [count, msg.paused()]
            : [
                count,
                playsNow === undefined
                  ? ""
                  : playsNow
                    ? msg.tray_plays_now({ what: playsNow })
                    : msg.tray_movie_plays_now(),
                s.left === undefined ? "" : msg.tray_left({ time: left(s.left) }),
              ];
  return {
    text: parts.filter(Boolean).join(" · "),
    ratio: s.ratio,
    waiting: s.hold === "stalled" || s.hold === "drive",
  };
};

export const readyWords = (r: Ready) => {
  const done = r.jobs.filter((j) => j.state !== "failed");
  const failed = r.jobs.filter(isFailure);
  const one = done.length === 1 ? done[0]?.episodeKey : undefined;
  return [
    one ? shortKey(one) : "",
    done.length > 1 && done.some((j) => j.episodeKey !== null)
      ? msg.tray_n_ready_to_watch({ count: done.length })
      : done.length
        ? msg.tray_ready_to_watch()
        : "",
    done.some((j) => j.state === "imported") ? msg.tray_sharing() : "",
    failed.length ? msg.tray_could_not_download() : "",
    failed.find((j) => j.reason)?.reason ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
};
