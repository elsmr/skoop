import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadDirFor, freeAt, hardlinks, PER_DRIVE, perDriveDir, pickRoot, type RootFacts } from "./disk";
import { unwrap } from "../test";

const GB = 1e9;
const at = (root: string, f: Partial<RootFacts> = {}): RootFacts => ({
  root,
  present: true,
  free: 100 * GB,
  costless: false,
  holdsTitle: false,
  holdsDownload: false,
  ...f,
});

test("a download partly placed stays on its root even when another has more room", () => {
  expect(pickRoot([at("/a", { holdsDownload: true, free: 1 * GB }), at("/b", { holdsTitle: true })], 5 * GB, 0)).toBe(
    "/a",
  );
});

test("the root holding the title wins while it has room, and loses once it has none", () => {
  const roots = [at("/a", { free: 500 * GB }), at("/b", { holdsTitle: true, free: 30 * GB })];
  expect(pickRoot(roots, 5 * GB, 20 * GB)).toBe("/b");
  expect(pickRoot(roots, 15 * GB, 20 * GB)).toBe("/a");
});

test("a hardlink needs no room, so the download's own drive fits when nearly full", () => {
  const roots = [at("/a", { free: 300 * GB }), at("/dl-drive", { costless: true, free: 25 * GB })];
  expect(pickRoot(roots, 40 * GB, 20 * GB)).toBe("/dl-drive");
});

test("otherwise the emptiest root, unknown free space last, and config order breaks ties", () => {
  expect(pickRoot([at("/a", { free: 50 * GB }), at("/b", { free: 80 * GB })], GB, 0)).toBe("/b");
  expect(pickRoot([at("/a", { free: undefined }), at("/b", { free: 1 * GB })], GB, 0)).toBe("/b");
  expect(pickRoot([at("/a"), at("/b")], GB, 0)).toBe("/a");
});

test("a root that does not exist is never picked, however empty it looks", () => {
  expect(pickRoot([at("/unplugged", { present: false, free: undefined }), at("/b", { free: GB })], 5 * GB, 0)).toBe(
    "/b",
  );
  expect(pickRoot([at("/unplugged", { present: false })], GB, 0)).toBeUndefined();
});

test("nothing has room: the best root is still picked", () => {
  expect(pickRoot([at("/a", { free: GB }), at("/b", { free: 2 * GB })], 10 * GB, 0)).toBe("/b");
  expect(pickRoot([], GB, 0)).toBeUndefined();
});

test("hardlinks: within one filesystem yes, into a missing folder no, no probe left behind", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  await mkdir(join(root, "dl"));
  await mkdir(join(root, "lib"));
  expect(await hardlinks(join(root, "dl"), join(root, "lib"))).toBeOk(true);
  expect(await hardlinks(join(root, "dl"), join(root, "missing"))).toBeOk(false);
  expect(await readdir(join(root, "lib"))).toEqual([]);
});

test("perDriveDir: the engine's own dir when the import hardlinks from it, the root's folder when it would copy, unless the root cannot hardlink at all", () => {
  expect(perDriveDir("/dl", at("/same", { costless: true }), true)).toBe("/dl");
  expect(perDriveDir("/dl", at("/other"), true)).toBe(join("/other", PER_DRIVE));
  expect(perDriveDir("/dl", at("/exfat"), false)).toBe("/dl");
  expect(perDriveDir("/dl", undefined, true)).toBe("/dl");
});

test("downloadDirFor: off reads nothing and keeps the engine's dir; on, a root on its filesystem keeps it too", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  await mkdir(join(root, "dl"));
  await mkdir(join(root, "lib"));
  expect(await downloadDirFor(false, "/dl", ["/unreadable"], [], GB, 0)).toBeOk("/dl");
  expect(await downloadDirFor(true, join(root, "dl"), [join(root, "lib")], [], GB, 0)).toBeOk(join(root, "dl"));
  expect(await readdir(join(root, "lib"))).toEqual([]);
});

test("freeAt: a per-drive folder not made yet reads its root's free space and is not made by asking", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  expect(unwrap(await freeAt(join(root, PER_DRIVE)))).toBeGreaterThan(0);
  expect(await readdir(root)).toEqual([]);
});
