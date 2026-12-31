import { mkdir, open, realpath, rename, rm, stat } from "node:fs/promises";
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

// Writes a small file whole or not at all: whatever goes wrong halfway leaves the one that was
// there. It keeps that one's mode unless told another, and a link stays a link.
export const replaceFile = async (path: string, data: string | Uint8Array, mode?: number): Promise<void> => {
  const target = await realpath(path).catch(() => path);
  const kept =
    mode ??
    (await stat(target)
      .then((s) => s.mode & 0o777)
      .catch(() => 0o666));
  // A name of its own, as two may write the same file at once.
  const tmp = `${target}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  const write = async () => {
    const file = await open(tmp, "wx", kept);
    await file
      .writeFile(data)
      .then(() => file.sync())
      .finally(() => file.close());
    await patient(() => rename(tmp, target));
  };
  await write().catch(async (e: unknown) => {
    await rm(tmp, { force: true }).catch(() => {});
    return Promise.reject(e);
  });
};
