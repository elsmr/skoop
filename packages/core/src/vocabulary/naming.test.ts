import { expect, test } from "bun:test";
import type { MediaItem } from "@skoop/contract";
import { episodeRelPath, movieRelPath, PRESETS, templatesFrom, validateTemplate } from "./naming";
import { posix } from "../test";

const movie: MediaItem = {
  imdbId: "tt0000001",
  kind: "movie",
  title: "Harbor Lights: Part II",
  year: 2017,
  ids: { tmdb: 42 },
};
const show: MediaItem = { imdbId: "tt0000002", kind: "series", title: "Quiet Signal", year: 2020, ids: {} };
const jf = templatesFrom({ preset: "jellyfin" });

test("jellyfin movie preset strips illegal characters", () => {
  expect(posix(movieRelPath(jf, { item: movie, ext: ".mkv" }))).toBe(
    "Harbor Lights - Part II (2017) [imdbid-tt0000001]/Harbor Lights - Part II (2017).mkv",
  );
});

test("jellyfin episode preset with multi-episode", () => {
  expect(posix(episodeRelPath(jf, { item: show, ext: "mkv", season: 1, episodes: [1, 2] }))).toBe(
    "Quiet Signal (2020) [imdbid-tt0000002]/Season 01/Quiet Signal S01E01-E02.mkv",
  );
});

test("plex preset keeps curly id tag", () => {
  expect(movieRelPath(templatesFrom({ preset: "plex" }), { item: movie, ext: "mp4" })).toContain("{imdb-tt0000001}");
});

test("custom template with filters", () => {
  const t = { movie: "{title | kebab}-{year}.{ext}", episode: PRESETS.jellyfin.episode };
  expect(movieRelPath(t, { item: movie, ext: "mkv" })).toBe("harbor-lights-part-ii-2017.mkv");
});

test("unknown placeholder fails loudly", () => {
  expect(() => validateTemplate("{nope}/{title}.{ext}", "movie")).toThrow();
});
