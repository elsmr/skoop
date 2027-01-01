import { readdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { isImdbId, type Kind, type MediaItem, type LibraryEntry } from "@skoop/contract";
import { inSpan } from "../telemetry";
import { parseRelease, isVideo, isSubtitle } from "../vocabulary/parse";
import { tagOf } from "./subtitles";
import { attemptAsync, errAsync, fail, fromSafe, okAsync, traverse, type RA, ResultAsync } from "@skoop/std/result";

// Disk is the only source of truth for what the library holds: the
// `[imdbid-…]` tag on a folder says what it is, the file names say which
// episodes. No index to keep in sync. A kind may span several roots (drives);
// a title is whatever its tagged folders hold across all of them.
export type Roots = { movies: string[]; series: string[] };

export const rootsOf = (roots: Roots, kind: Kind) => (kind === "movie" ? roots.movies : roots.series);
export const allRoots = (roots: Roots) => [...roots.movies, ...roots.series];
// By `relative`, not a prefix: on Windows a root typed `C:/Media` must hold
// `C:\Media\x`, and case does not matter.
export const isWithin = (path: string, root: string) => {
  const r = relative(root, path);
  return r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r);
};
export const rootOf = (roots: string[], path: string) => roots.find((r) => isWithin(path, r));

// Two roots where one holds the other: a title in the inner one would be
// read twice and written under the wrong kind.
export const overlapping = (roots: string[]): [string, string] | undefined =>
  roots.flatMap((a, i) => roots.flatMap((b, j): [string, string][] => (i !== j && isWithin(a, b) ? [[a, b]] : [])))[0];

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
        Promise.all(
          entries.map((e) =>
            e.isDirectory() ? walk(join(dir, e.name)).unwrapOr([]) : Promise.resolve([join(dir, e.name)]),
          ),
        ),
      ),
    )
    .map((nested) => nested.flat());

// As `walk`, for whoever deletes by the answer: a folder that cannot be read is a failure, not empty.
export const walkAll = (dir: string): RA<string[]> =>
  attemptAsync("library", readdir(dir, { withFileTypes: true }))
    .andThen((entries) =>
      traverse(entries, (e) => (e.isDirectory() ? walkAll(join(dir, e.name)) : okAsync([join(dir, e.name)]))),
    )
    .map((nested) => nested.flat());

export const MOVIE = "movie";

export const seasonKey = (season: number) => `S${String(season).padStart(2, "0")}`;
export const key = (season: number, episode: number) => `${seasonKey(season)}E${String(episode).padStart(2, "0")}`;
// A download's episodeKey: null for a movie, "S01" for a season pack, "S01E02" for one episode.
export const wantKey = (w: { season?: number; episode?: number }) =>
  w.season === undefined ? null : w.episode === undefined ? seasonKey(w.season) : key(w.season, w.episode);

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

// An unplugged drive can leave the folder it was mounted on: an empty one, of the
// system's disk. Told from a library that is empty by what was there before: `drives`
// are the folders seen on a drive in this run, or that had a download on theirs.
const drives = new Set<string>();
export const knowDrive = (dir: string) => void drives.add(dir);
export const unplugged = (dir: string): RA<boolean> =>
  attemptAsync("library", Promise.all([stat(dir), stat(dirname(dir)), stat(sep), readdir(dir)]))
    .map(([own, parent, system, names]) => {
      const mounted = own.dev !== parent.dev || own.dev !== system.dev;
      if (mounted && names.length > 0) drives.add(dir);
      return !mounted && names.length === 0 && drives.has(dir);
    })
    .orElse(() => okAsync(true));

// A root that cannot be listed is usually a drive that is not mounted.
const listed = (root: string): RA<string[]> => {
  const gone = () => fail("library", `cannot read library folder ${root}; is its drive connected?`);
  return unplugged(root).andThen((is) => (is ? errAsync(gone()) : attemptAsync("library", readdir(root)).mapErr(gone)));
};
const names = (root: string): RA<string[]> => listed(root).orElse(() => okAsync([]));

const tagged = (list: (root: string) => RA<string[]>, roots: Roots, item: MediaItem): RA<string[]> =>
  ResultAsync.combine(
    rootsOf(roots, item.kind).map((root) =>
      list(root).map((ns) => ns.filter((n) => imdbTag(n) === item.imdbId).map((n) => join(root, n))),
    ),
  ).map((lists) => lists.flat());

// The title's folders, one per root that holds part of it, in root order.
// An unreadable root contributes nothing: what is there still plays.
export const foldersOf = (roots: Roots, item: MediaItem): RA<string[]> => tagged(names, roots, item);

const filesIn = (folders: string[]): RA<string[][]> => ResultAsync.combine(folders.map(walk));

// Playable files of a title, each with its sidecar subtitle files. A walk of
// the title's folders on every call, which is why it is a span. A movie is
// one feature even when several drives hold a folder for it: the first wins.
export const filesOf = (roots: Roots, item: MediaItem): RA<MediaFile[]> =>
  inSpan("library files", { attributes: { "skoop.imdb": item.imdbId } }, (span) =>
    foldersOf(roots, item)
      .andThen(filesIn)
      .andTee((perFolder) => span.setAttribute("skoop.files", perFolder.flat().length))
      .map((perFolder) => {
        const all = perFolder.flatMap((files) => {
          const subs = files.filter((f) => isSubtitle(f));
          return keyed(item, files.filter(isVideo)).map((f) => ({
            ...f,
            sidecars: subs
              .filter((s) => dirname(s) === dirname(f.path) && basename(s).startsWith(`${stem(f.path)}.`))
              .map((s) => ({ path: s, ...tagOf(s) })),
          }));
        });
        return item.kind === "movie" ? all.slice(0, 1) : all;
      }),
  );

// `addedAt` is the folder's mtime (ISO 8601): when the title landed, or was
// last touched by an import. No index to keep in sync.
const entriesIn = (root: string, kind: Kind): RA<LibraryEntry[]> =>
  names(root).andThen((ns) =>
    ResultAsync.combine(
      ns.flatMap((folder) => {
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

// One entry per title: a title spread over several roots names the folder
// in the first and was added when its newest folder last changed.
const merged = (entries: LibraryEntry[]): LibraryEntry[] =>
  [...Map.groupBy(entries, (e) => e.imdbId).values()].flatMap(([first, ...rest]) => {
    if (!first) return [];
    const latest = [first, ...rest]
      .flatMap((e) => (e.addedAt ? [e.addedAt] : []))
      .toSorted()
      .at(-1);
    return [latest ? { ...first, addedAt: latest } : first];
  });

// Every title the library holds, by the tag on its folder.
export const libraryEntries = (roots: Roots): RA<LibraryEntry[]> =>
  ResultAsync.combine(
    (["movie", "series"] as const).flatMap((kind) => rootsOf(roots, kind).map((root) => entriesIn(root, kind))),
  ).map((lists) => merged(lists.flat()));

export const libraryIds = (roots: Roots): RA<Set<MediaItem["imdbId"]>> =>
  libraryEntries(roots).map((es) => new Set(es.map((e) => e.imdbId)));

// Episode keys ("S03E05") for a show, [MOVIE] for a present movie. What
// decides downloads, so an unreadable root fails it: with a drive unplugged,
// its episodes would look missing and be fetched again. With `wasOn`, only one
// that held some of the title does.
export const owned = (roots: Roots, item: MediaItem, wasOn: (root: string) => boolean = () => true): RA<Set<string>> =>
  tagged((root) => listed(root).orElse((f) => (wasOn(root) ? errAsync(f) : okAsync([]))), roots, item)
    .andThen(filesIn)
    .map((perFolder) => new Set(perFolder.flatMap((files) => keysOf(item, files.filter(isVideo)))));
