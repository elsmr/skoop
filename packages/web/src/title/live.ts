import type { DownloadRow, ItemDetail, MediaFile, Snapshot } from "@skoop/contract";
import { isActive } from "@/library/model";
import { brings } from "./play";

type Season = ItemDetail["seasons"][number];
// What these read of a download: the snapshot's rows carry more.
type FileProgress = { key?: string; bytes: number; doneBytes: number };
type Live = Pick<DownloadRow, "id" | "imdbId" | "episodeKey" | "state"> & { torrent?: { files: FileProgress[] } };

// How much of each file is here, 0–1, by its key, of those the title's downloads are bringing.
export const arrived = (downloads: Live[], imdbId: string) =>
  new Map(
    downloads
      .filter((j) => j.imdbId === imdbId && j.state === "downloading")
      .flatMap((j) => j.torrent?.files ?? [])
      .flatMap((f): [string, number][] => (f.key && f.bytes > 0 ? [[f.key, f.doneBytes / f.bytes]] : [])),
  );

// The title's episodes as the latest snapshot has them: `active` and `progress`
// read off its downloads the way the daemon builds them for GET /api/items/:imdb,
// so they move with every push instead of only when the detail is fetched.
// Without a snapshot yet, the fetched detail is all there is.
export const liveSeasons = (seasons: Season[], downloads: Live[] | undefined, imdbId: string): Season[] => {
  if (!downloads) return seasons;
  const mine = downloads.filter((j) => j.imdbId === imdbId);
  const here = arrived(downloads, imdbId);
  return seasons.map((s) => ({
    ...s,
    episodes: s.episodes.map((e) => ({
      ...e,
      active: mine.some((j) => isActive(j) && brings(j, imdbId, e.key)),
      progress: here.get(e.key),
    })),
  }));
};

// Changes when what is on disk for the title may have: a download starting or
// settling, a torrent file finishing (a pack's episode is placed then, while
// the rest goes on), the import's indexing starting or ending, or a listed
// file turning playable or complete. Undefined until both are known, so the
// first answers do not count as a change.
export const diskMoments = (
  snap:
    | { downloads: Live[]; indexing: Pick<Snapshot["indexing"][number], "imdbId" | "episodeKey" | "name" | "state">[] }
    | undefined,
  files: Pick<MediaFile, "key" | "downloading">[] | undefined,
  imdbId: string,
): string | undefined => {
  if (!snap || !files) return undefined;
  const downloads = snap.downloads
    .filter((j) => j.imdbId === imdbId)
    .map((j) => {
      const done = (j.torrent?.files ?? []).filter((f) => f.bytes > 0 && f.doneBytes >= f.bytes).length;
      return `${j.id}:${j.state}:${done}`;
    });
  const indexing = snap.indexing
    .filter((i) => i.imdbId === imdbId)
    .map((i) => `${i.episodeKey ?? ""}:${i.name}:${i.state}`);
  const listed = files.map((f) => `${f.key}:${f.downloading ? (f.downloading.ready ? "ready" : "early") : "whole"}`);
  return [downloads.toSorted(), indexing.toSorted(), listed.toSorted()].map((xs) => xs.join(",")).join("|");
};
