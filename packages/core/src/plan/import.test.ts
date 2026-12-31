import { afterEach, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { chmod, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaItem } from "@skoop/contract";
import { applyPlan, planImport, videosOf } from "./import";
import { templatesFrom } from "../vocabulary/naming";
import { hold, posix } from "../test";

afterEach(() => mock.restore());

const templates = templatesFrom({ preset: "jellyfin" });
const movies = { root: "/lib/Movies", templates };
const shows = { root: "/lib/Shows", templates };
const movie: MediaItem = { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };
const show: MediaItem = { imdbId: "tt0000002", kind: "series", title: "Quiet Signal", year: 2020, ids: {} };

test("movie: main video + matching subtitle, junk dropped", () => {
  const plan = planImport(movies, movie, "Harbor.Lights.2017.1080p.WEB-GRP", [
    "/dl/Harbor.Lights.2017.1080p.WEB-GRP/Harbor.Lights.2017.1080p.WEB-GRP.mkv",
    "/dl/Harbor.Lights.2017.1080p.WEB-GRP/Harbor.Lights.2017.1080p.WEB-GRP.en.srt",
    "/dl/Harbor.Lights.2017.1080p.WEB-GRP/Sample/sample.mkv",
    "/dl/Harbor.Lights.2017.1080p.WEB-GRP/GRP.txt",
  ]);
  expect(plan.moves.map((m) => posix(m.dst))).toEqual([
    "/lib/Movies/Harbor Lights (2017) [imdbid-tt0000001]/Harbor Lights (2017).mkv",
    "/lib/Movies/Harbor Lights (2017) [imdbid-tt0000001]/Harbor Lights (2017).en.srt",
  ]);
  expect(plan.skipped).toEqual([]);
});

test("videosOf: a movie's largest video that is no sample or extra, a show's episodes, under their library keys", () => {
  const file = (path: string, bytes = 100) => ({ path, bytes, doneBytes: 0 });
  const film = {
    name: "Harbor.Lights.2017.1080p",
    downloadDir: "/dl",
    files: [
      file("Harbor.Lights.2017.1080p/Sample/sample.mkv", 900),
      file("Harbor.Lights.2017.1080p/Featurettes/making-of.mkv", 800),
      file("Harbor.Lights.2017.1080p/Harbor.Lights.2017.1080p.mkv", 500),
      file("Harbor.Lights.2017.1080p/Harbor.Lights.2017.1080p.en.srt", 5),
    ],
  };
  expect(videosOf(movie, film).map((f) => [f.key, f.path])).toEqual([
    ["movie", "Harbor.Lights.2017.1080p/Harbor.Lights.2017.1080p.mkv"],
  ]);
  const pack = {
    name: "Quiet.Signal.S01.1080p",
    downloadDir: "/dl",
    files: [file("Quiet.Signal.S01.1080p/E01.mkv"), file("Quiet.Signal.S01.1080p/Quiet.Signal.S01E02.mkv")],
  };
  expect(videosOf(show, pack).map((f) => f.key)).toEqual(["S01E01", "S01E02"]);
});

test("videosOf: a sample or extra is passed over in a Windows path too", () => {
  const file = (path: string, bytes: number) => ({ path, bytes, doneBytes: 0 });
  const film = {
    name: "Harbor.Lights.2017.1080p",
    downloadDir: "C:\\dl",
    files: [
      file("Harbor.Lights.2017.1080p\\Sample\\sample.mkv", 900),
      file("Harbor.Lights.2017.1080p\\Featurettes\\making-of.mkv", 800),
      file("Harbor.Lights.2017.1080p\\Harbor.Lights.2017.1080p.mkv", 500),
    ],
  };
  expect(videosOf(movie, film).map((f) => f.path)).toEqual(["Harbor.Lights.2017.1080p\\Harbor.Lights.2017.1080p.mkv"]);
});

test("videosOf: each video carries the torrent's subtitles import places beside it", () => {
  const file = (path: string) => ({ path, bytes: 100, doneBytes: 0 });
  const film = {
    name: "Harbor.Lights.2017.1080p",
    downloadDir: "/dl",
    files: [
      file("Harbor.Lights.2017.1080p/Harbor.Lights.2017.1080p.mkv"),
      file("Harbor.Lights.2017.1080p/Subs/2_English.srt"),
      file("Harbor.Lights.2017.1080p/Sample/sample.en.srt"),
    ],
  };
  expect(videosOf(movie, film).map((f) => f.subtitles.map((s) => s.path))).toEqual([
    ["Harbor.Lights.2017.1080p/Subs/2_English.srt"],
  ]);
  const pack = {
    name: "Quiet.Signal.S01.1080p",
    downloadDir: "/dl",
    files: [
      file("Quiet.Signal.S01.1080p/Quiet.Signal.S01E01.mkv"),
      file("Quiet.Signal.S01.1080p/Quiet.Signal.S01E02.mkv"),
      file("Quiet.Signal.S01.1080p/Quiet.Signal.S01E02.en.srt"),
      file("Quiet.Signal.S01.1080p/Subs/Quiet.Signal.S01E01/2_English.srt"),
      file("Quiet.Signal.S01.1080p/Subs/English.srt"),
    ],
  };
  expect(videosOf(show, pack).map((f) => [f.key, f.subtitles.map((s) => s.path)])).toEqual([
    ["S01E01", ["Quiet.Signal.S01.1080p/Subs/Quiet.Signal.S01E01/2_English.srt"]],
    ["S01E02", ["Quiet.Signal.S01.1080p/Quiet.Signal.S01E02.en.srt"]],
  ]);
  const single = { ...pack, files: [pack.files[0], pack.files[4]].flatMap((f) => (f ? [f] : [])) };
  expect(videosOf(show, single).map((f) => f.subtitles.map((s) => s.path))).toEqual([
    ["Quiet.Signal.S01.1080p/Subs/English.srt"],
  ]);
});

test("season pack: episodes resolved from file names", () => {
  const plan = planImport(shows, show, "Quiet.Signal.S01.1080p.WEB-GRP", [
    "/dl/pack/Quiet.Signal.S01E01.1080p.WEB-GRP.mkv",
    "/dl/pack/Quiet.Signal.S01E02.1080p.WEB-GRP.mkv",
    "/dl/pack/03.mkv",
    "/dl/pack/extras.mkv",
  ]);
  expect(plan.moves.map((m) => posix(m.dst).split("/").pop())).toEqual([
    "Quiet Signal S01E01.mkv",
    "Quiet Signal S01E02.mkv",
    "Quiet Signal S01E03.mkv",
  ]);
  expect(plan.skipped.map((s) => s.file)).toEqual(["/dl/pack/extras.mkv"]);
});

test("applyPlan hardlinks, refuses paths outside roots, never overwrites", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const src = join(root, "dl", "a.mkv");
  await Bun.write(src, "video");
  const dst = join(root, "lib", "Movies", "A (2000)", "A (2000).mkv");
  expect(await applyPlan("hardlink", { moves: [{ src, dst }], skipped: [] }, [join(root, "lib", "Movies")])).toBeOk([
    expect.objectContaining({ strategy: "hardlink" }),
  ]);
  expect((await Bun.file(dst).stat()).nlink).toBe(2);

  await Bun.file(dst).delete();
  await Bun.write(dst, "user copy");
  expect(await applyPlan("hardlink", { moves: [{ src, dst }], skipped: [] }, [join(root, "lib", "Movies")])).toBeOk([
    expect.objectContaining({ strategy: "exists" }),
  ]);
  expect(await Bun.file(dst).text()).toBe("user copy");

  const outside = await applyPlan("hardlink", { moves: [{ src, dst: join(root, "elsewhere.mkv") }], skipped: [] }, [
    join(root, "lib"),
  ]);
  expect(outside.isErr()).toBe(true);
  expect(await readdir(root)).not.toContain("elsewhere.mkv");
});

test("indexer-prefixed file names are not junk", () => {
  const plan = planImport(movies, movie, "www.Example.org - Harbor.Lights.2017.1080p", [
    "/dl/www.Example.org - Harbor.Lights.2017.1080p.mkv",
  ]);
  expect(plan.moves.length).toBe(1);
});

test("season extras go to featurettes, root-level oddities are skipped", () => {
  const plan = planImport(shows, show, "Quiet Signal Season 6 [1080p]", [
    "/dl/pack/Quiet Signal S06E05 Title.mkv",
    "/dl/pack/Featurettes/Quiet Signal S06 - Gag Reel.mkv",
    "/dl/pack/Quiet Signal S06 - Bloopers.mkv",
  ]);
  expect(plan.moves.map((m) => posix(m.dst).split("/").slice(-2).join("/"))).toEqual([
    "Season 06/Quiet Signal S06E05.mkv",
    "featurettes/Quiet Signal S06 - Gag Reel.mkv",
  ]);
  expect(plan.skipped.map((s) => s.file.split("/").pop())).toEqual(["Quiet Signal S06 - Bloopers.mkv"]);
});

test("applyPlan move: identical file at destination removes the source (interrupted-run leftover)", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const src = join(root, "old", "a.mkv");
  const dst = join(root, "lib", "A (2000)", "A (2000).mkv");
  await Bun.write(src, "same bytes");
  await Bun.write(dst, "same bytes");
  expect(await applyPlan("move", { moves: [{ src, dst }], skipped: [] }, [join(root, "lib")])).toBeOk([
    expect.objectContaining({ strategy: "dedupe" }),
  ]);
  expect(await Bun.file(src).exists()).toBe(false);
  expect(await Bun.file(dst).text()).toBe("same bytes");
});

// Windows ignores a directory's read-only bit.
test.skipIf(process.platform === "win32")(
  "applyPlan move: permission failure surfaces instead of copying",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "skoop-"));
    const src = join(root, "locked", "a.mkv");
    await Bun.write(src, "x");
    await chmod(join(root, "locked"), 0o555);
    const r = await applyPlan("move", { moves: [{ src, dst: join(root, "lib", "a.mkv") }], skipped: [] }, [
      join(root, "lib"),
    ]);
    await chmod(join(root, "locked"), 0o755);
    expect(r).toBeErr(expect.objectContaining({ message: expect.stringMatching(/EACCES|permission/i) }));
  },
);

test("applyPlan: a truncated destination is finished from where it stopped, not recopied", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const src = join(root, "old", "a.mkv");
  const dst = join(root, "lib", "A (2000)", "A (2000).mkv");
  const bytes = crypto.getRandomValues(new Uint8Array(300_000));
  await Bun.write(src, bytes);
  await Bun.write(dst, bytes.subarray(0, 200_000));
  const before = (await Bun.file(dst).stat()).ino;
  expect(await applyPlan("move", { moves: [{ src, dst }], skipped: [] }, [join(root, "lib")])).toBeOk([
    expect.objectContaining({ strategy: "repaired" }),
  ]);
  expect((await Bun.file(dst).stat()).ino).toBe(before);
  expect(Buffer.compare(await Bun.file(dst).bytes(), bytes)).toBe(0);
  expect(await Bun.file(src).exists()).toBe(false);
});

const one = async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const src = join(root, "dl", "a.mkv");
  const dst = join(root, "lib", "A (2000)", "A (2000).mkv");
  const bytes = crypto.getRandomValues(new Uint8Array(300_000));
  await Bun.write(src, bytes);
  const place = (strategy: "copy" | "move") =>
    applyPlan(strategy, { moves: [{ src, dst }], skipped: [] }, [join(root, "lib")]);
  return { src, dst, bytes, place, beside: () => readdir(join(root, "lib", "A (2000)")) };
};

test("applyPlan copy: what a killed run left, whole in size or not, is made good and never stands for the film", async () => {
  const { dst, bytes, place, beside } = await one();
  // Windows sizes a copy first and fills it after.
  for (const left of [new Uint8Array(300_000), new Uint8Array(0), bytes.subarray(0, 200_000), bytes]) {
    await Bun.write(`${dst}.part`, left);
    expect(await place("copy")).toBeOk([expect.objectContaining({ strategy: "copy" })]);
    expect(Buffer.compare(await Bun.file(dst).bytes(), bytes)).toBe(0);
    expect(await beside()).toEqual(["A (2000).mkv"]);
    await Bun.file(dst).delete();
  }
});

test("applyPlan copy: until it is whole, a copy is not there under its final name", async () => {
  const { src, dst, place } = await one();
  const seen: boolean[] = [];
  const real = fs.rename;
  spyOn(fs, "rename").mockImplementation(async (from, to) => {
    seen.push(await Bun.file(dst).exists());
    return real(from, to);
  });
  expect(await place("copy")).toBeOk();
  expect(seen).toEqual([false]);
  expect(await Bun.file(src).exists()).toBe(true);
});

test("applyPlan move: a file of the user's that cannot be looked at is not replaced", async () => {
  const { src, dst, place } = await one();
  await Bun.write(dst, "the user's");
  spyOn(fs, "stat").mockImplementation((): Promise<never> =>
    Promise.reject(Object.assign(new Error("EIO: i/o error, stat"), { code: "EIO" })),
  );
  const r = await place("move");
  mock.restore();
  expect(r).toBeErr();
  expect(await Bun.file(dst).text()).toBe("the user's");
  expect(await Bun.file(src).exists()).toBe(true);
});

test.skipIf(process.platform !== "win32")(
  "applyPlan move: a download held for a moment is moved after; one held for long stays where it is",
  async () => {
    const { src, dst, bytes, place } = await one();
    const release = await hold(src, 60_000, { read: true });
    expect(await place("move")).toBeErr();
    expect(Buffer.compare(await Bun.file(src).bytes(), bytes)).toBe(0);
    expect(await Bun.file(dst).exists()).toBe(false);
    await release();
    await hold(src, 300, { read: true });
    expect(await place("move")).toBeOk([expect.objectContaining({ strategy: "move" })]);
    expect(Buffer.compare(await Bun.file(dst).bytes(), bytes)).toBe(0);
  },
  20_000,
);
