import { mkdir, open, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { backoff } from "@skoop/std/backoff";

// On Windows a file someone else has open cannot be renamed, replaced or deleted, and a virus
// scanner opens every new one. Elsewhere the last two are about rights, which do not pass.
const HELD = new Set<unknown>(process.platform === "win32" ? ["EBUSY", "EPERM", "EACCES"] : ["EBUSY"]);
const RETRIES = 5;

// `op` again, for a second or two, while a file it needs is held.
export const patient = <T>(op: () => Promise<T>, tried = 0): Promise<T> =>
  op().catch(async (e: unknown) => {
    if (tried === RETRIES || !(e instanceof Error && "code" in e && HELD.has(e.code))) return Promise.reject(e);
    await Bun.sleep(backoff(tried, { baseMs: 50, maxMs: 1_000 }));
    return patient(op, tried + 1);
  });

// Onto the disk, so that a power cut after it takes nothing back. Windows wants the right to
// write for it, which a read-only file does not give; that one is left to the system.
export const flush = async (path: string): Promise<void> => {
  const file = await open(path, process.platform === "win32" ? "r+" : "r").catch(() => undefined);
  await file?.sync().finally(() => file.close());
};

// The names in a folder; not every filesystem can, and Windows never.
export const flushDir = (dir: string): Promise<void> => flush(dir).catch(() => {});

// A file mounted into a container by itself cannot be renamed onto (EBUSY), and the folder around
// it may not be ours to write in.
const IN_PLACE = new Set<unknown>(process.platform === "win32" ? [] : ["EBUSY", "EACCES", "EPERM", "EROFS"]);

// Writes a small file whole or not at all: whatever goes wrong halfway leaves the one that was
// there. It keeps that one's owner, and its mode unless told another; a link stays a link. Only
// where nothing can be renamed onto the file is it written in place.
export const replaceFile = async (path: string, data: string | Uint8Array, mode?: number): Promise<void> => {
  const target = await realpath(path).catch(() => path);
  const old = await stat(target).catch(() => undefined);
  // A name of its own, as two may write the same file at once.
  const tmp = `${target}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  const write = async () => {
    const file = await open(tmp, "wx", mode ?? (old ? old.mode & 0o777 : 0o666));
    const fill = async () => {
      // Only root may give a file away; anyone else owns the old one already, or cannot help it.
      if (old && process.platform !== "win32") await file.chown(old.uid, old.gid).catch(() => {});
      await file.writeFile(data);
      await file.sync();
    };
    await fill().finally(() => file.close());
    await patient(() => rename(tmp, target));
  };
  await write().catch(async (e: unknown) => {
    await rm(tmp, { force: true }).catch(() => {});
    return old?.isFile() && e instanceof Error && "code" in e && IN_PLACE.has(e.code)
      ? writeFile(target, data)
      : Promise.reject(e);
  });
};
