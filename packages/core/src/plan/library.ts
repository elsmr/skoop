import { readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { attemptAsync, fromSafe, okAsync, type RA, ResultAsync } from "../result";
import { inSpan } from "../telemetry";
import { isImdbId, type MediaItem } from "../types";
import { parseRelease, SUBTITLE_EXT, VIDEO_EXT } from "../vocabulary/parse";
import { tagOf } from "./subtitles";

// Disk is the only source of truth for what the library holds: the
// `[imdbid-…]` tag on a folder says what it is, the file names say which
// episodes. No index to keep in sync.
export type Roots = { movies: string; series: string };

export const imdbTag = (name: string) =>
  name
    .match(/\[imdbid-(tt\d+)\]|\{imdb-(tt\d+)\}/i)
    ?.slice(1)
    .find((s): s is `tt${string}` => s !== undefined && isImdbId(s));

// Unreadable directories contribute nothing rather than aborting the scan.
export const walk = (dir: string): RA<string[]> =>
  attemptAsync("library", readdir(dir, { withFileTypes: true }))
    .orElse(() => okAsync([]))
    .andThen((entries) =>
      fromSafe(
        Promise.all(entries.map((e) => (e.isDirectory() ? walk(join(dir, e.name)).unwrapOr([]) : [join(dir, e.name)]))),
      ),
    )
    .map((nested) => nested.flat());

export const MOVIE = "movie";

export const seasonKey = (season: number) => `S${String(season).padStart(2, "0")}`;
export const key = (season: number, episode: number) => `${seasonKey(season)}E${String(episode).padStart(2, "0")}`;
// A download's episodeKey: null for a movie, "S01" for a season pack, "S01E02" for one episode.
export const wantKey = (w: { season?: number; episode?: number }) =>
  w.season === undefined ? null : w.episode === undefined ? seasonKey(w.season) : key(w.season, w.episode);

const ext = (f: string) => extname(f).slice(1).toLowerCase();
const isVideo = (f: string) => VIDEO_EXT.has(ext(f));
const stem = (f: string) => basename(f).replace(/\.[^.]+$/, "");

// A movie folder may hold extras (featurettes/…) one directory deeper, so
// the shortest path is the feature.
const keyed = (item: MediaItem, files: string[]): { key: string; path: string }[] =>
  item.kind === "movie"
    ? files
        .toSorted((a, b) => a.length - b.length)
        .slice(0, 1)
        .map((path) => ({ key: MOVIE, path }))
    : files.flatMap((f) => {
        const { type, season, episodes } = parseRelease(basename(f));
        return type === "episode" && season !== undefined
          ? episodes.map((e) => ({ key: key(season, e), path: f }))
          : [];
      });

const keysOf = (item: MediaItem, files: string[]): string[] => keyed(item, files).map((k) => k.key);

export type Sidecar = { path: string; lang?: string; flag?: "forced" | "sdh" };
export type MediaFile = { key: string; path: string; sidecars: Sidecar[] };

// Playable files of a title, each with its sidecar subtitle files. A walk of
// the title's folder on every call, which is why it is a span.
export const filesOf = (roots: Roots, item: MediaItem): RA<MediaFile[]> =>
  inSpan("library files", { attributes: { "skoop.imdb": item.imdbId } }, (span) =>
    folderOf(roots, item)
      .andThen((dir) => (dir ? walk(dir) : okAsync([])))
      .andTee((files) => span.setAttribute("skoop.files", files.length))
      .map((files) => {
        const subs = files.filter((f) => SUBTITLE_EXT.has(ext(f)));
        return keyed(item, files.filter(isVideo)).map((f) => ({
          ...f,
          sidecars: subs
            .filter((s) => dirname(s) === dirname(f.path) && basename(s).startsWith(`${stem(f.path)}.`))
            .map((s) => ({ path: s, ...tagOf(s) })),
        }));
      }),
  );

// `addedAt` is the folder's mtime (ISO 8601): when the title landed, or was
// last touched by an import. No index to keep in sync.
export type LibraryEntry = { imdbId: MediaItem["imdbId"]; kind: MediaItem["kind"]; folder: string; addedAt?: string };

// Every title the library holds, by the tag on its folder.
export const libraryEntries = (roots: Roots): RA<LibraryEntry[]> =>
  ResultAsync.combine(
    (["movie", "series"] as const).map((kind) => {
      const root = kind === "movie" ? roots.movies : roots.series;
      return attemptAsync("library", readdir(root))
        .orElse(() => okAsync([]))
        .andThen((names) =>
          ResultAsync.combine(
            names.flatMap((folder) => {
              const imdbId = imdbTag(folder);
              if (!imdbId) return [];
              return [
                attemptAsync("library", stat(join(root, folder)))
                  .map((s): LibraryEntry => ({ imdbId, kind, folder, addedAt: s.mtime.toISOString() }))
                  .orElse(() => okAsync<LibraryEntry>({ imdbId, kind, folder })),
              ];
            }),
          ),
        );
    }),
  ).map((lists) => lists.flat());

export const libraryIds = (roots: Roots): RA<Set<MediaItem["imdbId"]>> =>
  libraryEntries(roots).map((es) => new Set(es.map((e) => e.imdbId)));

// The title's folder in the library, if it has one.
export const folderOf = (roots: Roots, item: MediaItem): RA<string | undefined> => {
  const root = item.kind === "movie" ? roots.movies : roots.series;
  return attemptAsync("library", readdir(root))
    .orElse(() => okAsync([]))
    .map((names) => {
      const dir = names.find((n) => imdbTag(n) === item.imdbId);
      return dir ? join(root, dir) : undefined;
    });
};

// Episode keys ("S03E05") for a show, [MOVIE] for a present movie.
export const owned = (roots: Roots, item: MediaItem): RA<Set<string>> => {
  const root = item.kind === "movie" ? roots.movies : roots.series;
  return attemptAsync("library", readdir(root))
    .orElse(() => okAsync([]))
    .andThen((names) => {
      const dir = names.find((n) => imdbTag(n) === item.imdbId);
      return dir ? walk(join(root, dir)) : okAsync([]);
    })
    .map((files) => new Set(keysOf(item, files.filter(isVideo))));
};
