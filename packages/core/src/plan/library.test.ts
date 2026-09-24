import { expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImdbId, MediaItem } from "@skoop/contract";

const tt = (id: ImdbId) => id;
import { owned } from "./library";
import "../test";

const show: MediaItem = { imdbId: tt("tt0000002"), kind: "series", title: "Quiet Signal", year: 2020, ids: {} };
const movie: MediaItem = { imdbId: tt("tt0000001"), kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };

test("owned reads episodes from the tagged show folder; subtitles do not count", async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const roots = { movies: join(root, "Movies"), series: join(root, "Shows") };
  const s1 = join(roots.series, "Quiet Signal (2020) [imdbid-tt0000002]", "Season 01");
  await mkdir(s1, { recursive: true });
  await mkdir(roots.movies, { recursive: true });
  await Bun.write(join(s1, "Quiet Signal S01E01.mkv"), "x");
  await Bun.write(join(s1, "Quiet Signal S01E02.mkv"), "x");
  await Bun.write(join(s1, "Quiet Signal S01E03.en.srt"), "x");
  await mkdir(join(roots.series, "Other Show (2001) [imdbid-tt0000009]"), { recursive: true });

  expect(await owned(roots, show)).toBeOk(new Set(["S01E01", "S01E02"]));
  expect(await owned(roots, movie)).toBeOk(new Set());
  expect(await owned({ movies: "/nonexistent", series: "/nonexistent" }, show)).toBeOk(new Set());
});
