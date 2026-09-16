import { expect, test } from "bun:test";
import type { MediaItem, Release } from "../types";
import { matches } from "./search";

const movie: MediaItem = { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };
const show: MediaItem = { imdbId: "tt0000002", kind: "show", title: "Quiet Signal", year: 2020, ids: {} };
const rel = (title: string): Release => ({ indexer: "t", title });

test("movie matches title+year, rejects other years, episodes and other titles", () => {
  expect(matches({ item: movie }, rel("Harbor.Lights.2017.1080p.WEB"))).toBe(true);
  expect(matches({ item: movie }, rel("Harbor.Lights.2009.1080p.WEB"))).toBe(false);
  expect(matches({ item: movie }, rel("Harbor.Lights.S01E01.1080p.WEB"))).toBe(false);
  expect(matches({ item: movie }, rel("Harbor.Nights.2017.1080p.WEB"))).toBe(false);
});

test("show season wants packs or episodes of that season", () => {
  expect(matches({ item: show, season: 1 }, rel("Quiet.Signal.S01.1080p.WEB"))).toBe(true);
  expect(matches({ item: show, season: 1 }, rel("Quiet.Signal.S01E03.1080p.WEB"))).toBe(true);
  expect(matches({ item: show, season: 2 }, rel("Quiet.Signal.S01.1080p.WEB"))).toBe(false);
  expect(matches({ item: show, season: 1, episode: 3 }, rel("Quiet.Signal.S01E03.1080p.WEB"))).toBe(true);
  expect(matches({ item: show, season: 1, episode: 3 }, rel("Quiet.Signal.S01.1080p.WEB"))).toBe(false);
});

test("sequels and prefixed titles do not match", () => {
  expect(matches({ item: movie }, rel("Harbor.Lights.Reloaded.2017.1080p.WEB"))).toBe(false);
  expect(matches({ item: movie }, rel("Harbor.2017.1080p.WEB"))).toBe(false);
});
