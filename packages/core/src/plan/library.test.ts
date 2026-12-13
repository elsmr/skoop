import { expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImdbId, MediaItem } from "@skoop/contract";

const tt = (id: ImdbId) => id;
import { filesOf, isWithin, libraryEntries, overlapping, owned } from "./library";
import "../test";

const show: MediaItem = { imdbId: tt("tt0000002"), kind: "series", title: "Quiet Signal", year: 2020, ids: {} };
const movie: MediaItem = { imdbId: tt("tt0000001"), kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };

test("owned reads episodes from the tagged show folder, subtitles do not count, an unreadable root fails it", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const roots = { movies: [join(root, "Movies")], series: [join(root, "Shows")] };
  const s1 = join(root, "Shows", "Quiet Signal (2020) [imdbid-tt0000002]", "Season 01");
  await mkdir(s1, { recursive: true });
  await mkdir(join(root, "Movies"), { recursive: true });
  await Bun.write(join(s1, "Quiet Signal S01E01.mkv"), "x");
  await Bun.write(join(s1, "Quiet Signal S01E02.mkv"), "x");
  await Bun.write(join(s1, "Quiet Signal S01E03.en.srt"), "x");
  await mkdir(join(root, "Shows", "Other Show (2001) [imdbid-tt0000009]"), { recursive: true });

  expect(await owned(roots, show)).toBeOk(new Set(["S01E01", "S01E02"]));
  expect(await owned(roots, movie)).toBeOk(new Set());
  expect(await owned({ movies: [], series: [join(root, "Shows"), "/unplugged/Shows"] }, show)).toBeErr(
    expect.objectContaining({ message: expect.stringContaining("/unplugged/Shows") }),
  );
});

test("a show split across two roots is one title with every episode", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const [a, b] = [join(root, "a", "Shows"), join(root, "b", "Shows")];
  const roots = { movies: [join(root, "a", "Movies")], series: [a, b] };
  const folder = "Quiet Signal (2020) [imdbid-tt0000002]";
  await mkdir(join(a, folder, "Season 01"), { recursive: true });
  await mkdir(join(b, folder, "Season 02"), { recursive: true });
  await Bun.write(join(a, folder, "Season 01", "Quiet Signal S01E01.mkv"), "x");
  await Bun.write(join(b, folder, "Season 02", "Quiet Signal S02E01.mkv"), "x");
  await Bun.write(join(b, folder, "Season 02", "Quiet Signal S02E01.en.srt"), "x");

  expect(await owned(roots, show)).toBeOk(new Set(["S01E01", "S02E01"]));
  const files = (await filesOf(roots, show))._unsafeUnwrap();
  expect(files.map((f) => [f.key, f.sidecars.length])).toEqual([
    ["S01E01", 0],
    ["S02E01", 1],
  ]);
  expect((await libraryEntries(roots))._unsafeUnwrap()).toEqual([
    expect.objectContaining({ imdbId: "tt0000002", kind: "series", folder }),
  ]);
});

test("a root inside another root overlaps; siblings sharing a prefix do not", () => {
  expect(overlapping(["/m/Movies", "/m/Movies 2"])).toBeUndefined();
  expect(overlapping(["/m", "/m/Series"])).toEqual(["/m/Series", "/m"]);
  expect(overlapping(["/m/Movies", "/m/Movies"])).toEqual(["/m/Movies", "/m/Movies"]);
});

test.skipIf(process.platform !== "win32")("on Windows a root holds its paths whatever the slashes and case", () => {
  expect(isWithin("C:\\Media\\Movies\\A (2000)\\a.mkv", "c:/media/movies")).toBe(true);
  expect(isWithin("D:\\Media\\Movies", "C:\\Media")).toBe(false);
  expect(overlapping(["C:/Media", "C:\\Media\\Series"])).toEqual(["C:\\Media\\Series", "C:/Media"]);
});
