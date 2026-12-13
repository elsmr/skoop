import { statfs } from "node:fs/promises";
import { attemptAsync, okAsync, type RA } from "@skoop/std/result";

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

export const sameFilesystem = (a: string, b: string): RA<boolean> =>
  attemptAsync("disk", Promise.all([Bun.file(a).stat(), Bun.file(b).stat()])).map(([sa, sb]) => sa.dev === sb.dev);

export const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
