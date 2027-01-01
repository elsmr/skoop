import { access, constants, link, rename, rm, stat, statfs } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { LibraryFolder } from "@skoop/contract";
import type { Strategy } from "./import";
import { isWithin } from "./library";
import { attemptAsync, fromSafe, okAsync, type RA, ResultAsync } from "@skoop/std/result";

// Unknown free space is not an error: the caller decides whether to trust it.
// SKOOP_E2E_FREE_GB stands in for the disk: the fakes' releases claim GBs, and whether they fit
// must not depend on the machine the tests run on.
export const freeBytes = (dir: string): RA<number | undefined> => {
  const fake = process.env.SKOOP_E2E_FREE_GB;
  if (fake !== undefined) return okAsync(Number(fake) * 1e9);
  return attemptAsync("disk", statfs(dir))
    .map((s): number | undefined => s.bavail * s.bsize)
    .orElse(() => okAsync(undefined));
};

const isDirectory = (dir: string): RA<boolean> =>
  attemptAsync("disk", stat(dir))
    .map((s) => s.isDirectory())
    .orElse(() => okAsync(false));

export const sameFilesystem = (a: string, b: string): RA<boolean> =>
  attemptAsync("disk", Promise.all([Bun.file(a).stat(), Bun.file(b).stat()])).map(([sa, sb]) => sa.dev === sb.dev);

// A drive that is not connected, or one that can only be read, takes no import.
const isWritable = (dir: string): RA<boolean> =>
  isDirectory(dir).andThen((is) =>
    is
      ? attemptAsync("disk", access(dir, constants.W_OK))
          .map(() => true)
          .orElse(() => okAsync(false))
      : okAsync(false),
  );

// Tried rather than inferred: FAT and exFAT have no hardlinks, and two folders
// of one disk that are mounted apart, as a container's are, share a device
// number while nothing can be linked or renamed from the one into the other.
const probe = (by: typeof link, from: string, dir: string): RA<boolean> => {
  const name = `.skoop-link-probe-${crypto.randomUUID()}`;
  const [src, dst] = [join(from, name), join(dir, `${name}.2`)];
  return fromSafe(
    Bun.write(src, "", { createPath: false })
      .then(() => by(src, dst))
      .then(
        () => true,
        () => false,
      )
      // Best-effort: on Windows `rm` can fail even with `force` (EFAULT).
      .finally(() => Promise.allSettled([rm(src, { force: true }), rm(dst, { force: true })])),
  );
};

// Once per pair of folders, while these are the same folders: the daemon watches
// the download folder, and a pass that leaves a trace there starts the next.
const probed = new Map<string, RA<boolean>>();
const reaches = (by: typeof link, from: string, dir: string): RA<boolean> =>
  attemptAsync("disk", Promise.all([stat(from), stat(dir)])).andThen((stats) => {
    const key = JSON.stringify([by.name, from, dir, ...stats.map((s) => [s.dev, s.ino])]);
    const answer = probed.get(key) ?? probe(by, from, dir);
    probed.set(key, answer);
    return answer;
  });

export const linksWithin = (dir: string): RA<boolean> => reaches(link, dir, dir);

// Whether a file in `from` can be placed in `dir` without a copy. An external
// client's folder may be one Skoop only reads; then the device number has to do.
const placeable = (by: typeof link, from: string, dir: string): RA<boolean> =>
  sameFilesystem(from, dir)
    .andThen((same) => (same ? isWritable(from).andThen((w) => reaches(by, w ? from : dir, dir)) : okAsync(false)))
    .orElse(() => okAsync(false));

export const hardlinks = (from: string, dir: string): RA<boolean> => placeable(link, from, dir);

export const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

// What choosing a root for an import depends on. `costless`: the import's
// hardlink or rename from the download dir lands there, taking no space.
export type RootFacts = {
  root: string;
  usable: boolean;
  free?: number;
  costless: boolean;
  holdsTitle: boolean;
  holdsDownload: boolean;
  chosen: boolean;
};

// Where an import of `bytes` goes among its kind's roots. Only a root that
// exists: creating a missing one would write onto whatever disk holds the
// mount point of an unplugged drive. A download already partly placed, or made
// on a root's drive, stays there; otherwise a root with room (`keep` left
// free), then the one already holding the title, then the one chosen for new
// titles if it has room, then one the import takes no space on, then the emptiest; the
// configured order breaks ties. When nothing has room the best is still
// picked, and the write says why.
export const pickRoot = (facts: RootFacts[], bytes: number, keep: number): string | undefined => {
  const fits = (f: RootFacts) => f.free === undefined || f.free - (f.costless ? 0 : bytes) >= keep;
  const key = (f: RootFacts) =>
    [f.holdsDownload, fits(f), f.holdsTitle, f.chosen && fits(f), f.costless].map(Number).concat(f.free ?? 0);
  const before = (a: RootFacts, b: RootFacts) => {
    const kb = key(b);
    return key(a).reduce((d, x, i) => d || (kb[i] ?? 0) - x, 0);
  };
  return facts.filter((f) => f.usable).toSorted(before)[0]?.root;
};

const takesNoSpace = (strategy: Strategy, from: string, root: string): RA<boolean> =>
  strategy === "hardlink"
    ? placeable(link, from, root)
    : strategy === "move"
      ? placeable(rename, from, root)
      : okAsync(false);

export const samePath = (a: string, b: string) => relative(a, b) === "";

// What a root is weighed for: the title's folders, this download's files
// already in the library, and the root the user chose for new titles.
export type Weighed = { held: string[]; placed?: string[]; chosen?: string };

// The facts above, read from disk.
export const rootFacts = (
  roots: string[],
  downloadDir: string,
  strategy: Strategy,
  { held, placed = [], chosen }: Weighed,
): RA<RootFacts[]> =>
  ResultAsync.combine(
    roots.map((root) =>
      ResultAsync.combine([isWritable(root), freeBytes(root), takesNoSpace(strategy, downloadDir, root)]).map(
        ([usable, free, costless]): RootFacts => ({
          root,
          usable,
          free,
          costless,
          holdsTitle: held.some((p) => isWithin(p, root)),
          holdsDownload: placed.some((p) => isWithin(p, root)) || samePath(downloadDir, join(root, PER_DRIVE)),
          chosen: chosen !== undefined && samePath(chosen, root),
        }),
      ),
    ),
  );

// A root as Settings shows it.
export const folderOf = (path: string): RA<LibraryFolder> =>
  ResultAsync.combine([isWritable(path), freeBytes(path)]).map(([usable, free]) => ({
    path,
    usable,
    ...(usable && free !== undefined && { free }),
  }));

// Inside the root so Skoop still writes nowhere else; a dotfolder, so the
// library and organize pass over it.
export const PER_DRIVE = ".skoop-downloads";

// Where the built-in engine downloads a torrent bound for `root`: its own
// dir, unless an import from there would copy and `root`'s filesystem can
// hardlink at all; then a folder on that filesystem, so the import hardlinks.
export const perDriveDir = (base: string, root: RootFacts | undefined, links: boolean): string =>
  root && !root.costless && links ? join(root.root, PER_DRIVE) : base;

// perDriveDir for the root an import of `bytes` would pick today. `on` is
// clients.builtin.per_drive with the hardlink strategy; off, nothing is read.
export const downloadDirFor = (
  on: boolean,
  base: string,
  roots: string[],
  title: Weighed,
  bytes: number,
  keep: number,
): RA<string> => {
  if (!on) return okAsync(base);
  return rootFacts(roots, base, "hardlink", title)
    .map((facts) => facts.find((f) => f.root === pickRoot(facts, bytes, keep)))
    .andThen((root) =>
      (root && !root.costless ? linksWithin(root.root) : okAsync(false)).map((links) => perDriveDir(base, root, links)),
    );
};

// freeBytes of where a download goes. The engine makes a per-drive folder
// only when a torrent goes there; until then its root answers.
export const freeAt = (dir: string): RA<number | undefined> =>
  isDirectory(dir).andThen((is) => freeBytes(is ? dir : dirname(dir)));
