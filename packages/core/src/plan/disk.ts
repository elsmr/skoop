import { link, rm, stat, statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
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

// Tried rather than inferred from the filesystem's type: FAT and exFAT have
// no hardlinks, and how each OS names them differs.
const linksWithin = (dir: string): RA<boolean> => {
  const probe = join(dir, `.skoop-link-probe-${process.pid}`);
  return fromSafe(
    Bun.write(probe, "")
      .then(() => link(probe, `${probe}.2`))
      .then(
        () => true,
        () => false,
      )
      // Best-effort: on Windows `rm` can fail even with `force` (EFAULT).
      .finally(() => Promise.allSettled([rm(probe, { force: true }), rm(`${probe}.2`, { force: true })])),
  );
};

// Whether a file in `from` can be hardlinked into `dir`.
export const hardlinks = (from: string, dir: string): RA<boolean> =>
  sameFilesystem(from, dir)
    .andThen((same) => (same ? linksWithin(dir) : okAsync(false)))
    .orElse(() => okAsync(false));

export const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

// What choosing a root for an import depends on. `costless`: the import's
// hardlink or rename from the download dir lands there, taking no space.
export type RootFacts = {
  root: string;
  present: boolean;
  free?: number;
  costless: boolean;
  holdsTitle: boolean;
  holdsDownload: boolean;
};

// Where an import of `bytes` goes among its kind's roots. Only a root that
// exists: creating a missing one would write onto whatever disk holds the
// mount point of an unplugged drive. A download already partly placed stays
// where it started; otherwise a root with room (`keep` left free), then the
// one already holding the title, then one the import takes no space on, then
// the emptiest; the configured order breaks ties. When nothing has room the
// best is still picked, and the write says why.
export const pickRoot = (facts: RootFacts[], bytes: number, keep: number): string | undefined => {
  const fits = (f: RootFacts) => f.free === undefined || f.free - (f.costless ? 0 : bytes) >= keep;
  const key = (f: RootFacts) => [f.holdsDownload, fits(f), f.holdsTitle, f.costless].map(Number).concat(f.free ?? 0);
  const before = (a: RootFacts, b: RootFacts) => {
    const kb = key(b);
    return key(a).reduce((d, x, i) => d || (kb[i] ?? 0) - x, 0);
  };
  return facts.filter((f) => f.present).toSorted(before)[0]?.root;
};

const takesNoSpace = (strategy: Strategy, from: string, root: string): RA<boolean> =>
  strategy === "hardlink"
    ? hardlinks(from, root)
    : strategy === "move"
      ? sameFilesystem(from, root).orElse(() => okAsync(false))
      : okAsync(false);

// The facts above, read from disk. `held` is the title's folders, `placed`
// the download's files already in the library.
export const rootFacts = (
  roots: string[],
  downloadDir: string,
  strategy: Strategy,
  held: string[],
  placed: string[],
): RA<RootFacts[]> =>
  ResultAsync.combine(
    roots.map((root) =>
      ResultAsync.combine([isDirectory(root), freeBytes(root), takesNoSpace(strategy, downloadDir, root)]).map(
        ([present, free, costless]): RootFacts => ({
          root,
          present,
          free,
          costless,
          holdsTitle: held.some((p) => isWithin(p, root)),
          holdsDownload: placed.some((p) => isWithin(p, root)),
        }),
      ),
    ),
  );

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
  held: string[],
  bytes: number,
  keep: number,
): RA<string> => {
  if (!on) return okAsync(base);
  return rootFacts(roots, base, "hardlink", held, [])
    .map((facts) => facts.find((f) => f.root === pickRoot(facts, bytes, keep)))
    .andThen((root) =>
      (root && !root.costless ? linksWithin(root.root) : okAsync(false)).map((links) => perDriveDir(base, root, links)),
    );
};

// freeBytes of where a download goes. The engine makes a per-drive folder
// only when a torrent goes there; until then its root answers.
export const freeAt = (dir: string): RA<number | undefined> =>
  isDirectory(dir).andThen((is) => freeBytes(is ? dir : dirname(dir)));
