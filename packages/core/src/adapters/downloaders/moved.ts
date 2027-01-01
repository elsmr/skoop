import { rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import * as v from "valibot";
import { attempt } from "@skoop/std/result";
import { flush, flushDir, patient, replaceFile } from "../../files";

// Files of a torrent that were renamed into the library, for a drive without
// hardlinks. rqbit holds them open and goes on; this is what it is told when it
// starts again. `index` is the file's place in the metainfo, which has `count`.
const MovedFile = v.object({
  index: v.number(),
  bytes: v.number(),
  from: v.string(),
  to: v.string(),
  // False until the rename is known to be on the disk.
  done: v.boolean(),
  // It was missing from the library once. What is under `from` after that is no
  // more than the edges the next file shares a piece with.
  gone: v.optional(v.boolean()),
});
export const Moved = v.object({ count: v.number(), files: v.array(MovedFile) });
export type Moved = v.InferOutput<typeof Moved>;

const sizeOf = (path: string) =>
  stat(path).then(
    (s) => s.size,
    () => undefined,
  );

export const readMoved = (file: string): Promise<Moved | undefined> =>
  Bun.file(file)
    .text()
    .then(
      (text) => attempt("moved", () => v.parse(Moved, JSON.parse(text))).unwrapOr(undefined),
      () => undefined,
    );

// Written down before the rename and again after: a stop in between is told from
// a file that someone deleted from the library since. On the disk each time, as
// these drives have no journal and are the ones people pull out.
export const moveOne = async (
  file: string,
  before: Moved | undefined,
  count: number,
  move: { index: number; bytes: number; from: string; to: string },
): Promise<Moved> => {
  const others = before?.files.filter((f) => f.index !== move.index) ?? [];
  const now = (done: boolean): Moved => ({ count, files: [...others, { ...move, done }] });
  await flush(move.from);
  await replaceFile(file, JSON.stringify(now(false)));
  // Right before, as a rename takes the place of what is there.
  const free = async () =>
    (await sizeOf(move.to)) === undefined ? undefined : Promise.reject(new Error(`${move.to} is there already`));
  await patient(() => free().then(() => rename(move.from, move.to))).catch(async (e: unknown) => {
    await (before ? replaceFile(file, JSON.stringify(before)) : rm(file, { force: true })).catch(() => {});
    return Promise.reject(e);
  });
  await flushDir(dirname(move.to));
  await replaceFile(file, JSON.stringify(now(true)));
  return now(true);
};

// What to add the torrent with. A moved file is never fetched again: one that is
// gone from the library, or another by now, was someone's choice. One that is back
// where it came from never went.
export const resume = async (moved: Moved) => {
  const found = await Promise.all(
    moved.files.map(async (f) => {
      const here = (await sizeOf(f.to)) === f.bytes;
      const went = here || f.gone === true || (f.done && (await sizeOf(f.from)) !== f.bytes);
      return { f: { ...f, done: true, gone: !here }, here, went };
    }),
  );
  const files = found.flatMap(({ f, went }) => (went ? [f] : []));
  const here = found.flatMap(({ f, here: is }) => (is ? [f] : []));
  const gone = new Set(files.map((f) => f.index));
  return {
    moved: { ...moved, files },
    at: here.map((f) => ({ index: f.index, path: f.to })),
    wanted: Array.from({ length: moved.count }, (_, i) => i).filter((i) => !gone.has(i)),
  };
};
