import { statfs } from "node:fs/promises";
import { attemptAsync, okAsync, type RA } from "@skoop/std/result";

// Unknown free space is not an error: the caller decides whether to trust it.
export const freeBytes = (dir: string): RA<number | undefined> =>
  attemptAsync("disk", statfs(dir))
    .map((s): number | undefined => Number(s.bavail) * Number(s.bsize))
    .orElse(() => okAsync(undefined));

export const sameFilesystem = (a: string, b: string): RA<boolean> =>
  attemptAsync("disk", Promise.all([Bun.file(a).stat(), Bun.file(b).stat()])).map(([sa, sb]) => sa.dev === sb.dev);

export const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
