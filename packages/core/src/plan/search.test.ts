import { expect, test } from "bun:test";
import type { Indexer, MediaItem, Release, Scored } from "@skoop/contract";
import { parseRelease } from "../vocabulary/parse";
import { BUILTINS } from "../vocabulary/quality";
import { findReleases, matches, streamFirst } from "./search";
import { errAsync, fail, okAsync } from "@skoop/std/result";

const movie: MediaItem = { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };
const show: MediaItem = { imdbId: "tt0000002", kind: "series", title: "Quiet Signal", year: 2020, ids: {} };
const rel = (title: string): Release => ({ indexer: "t", title });

test("movie matches title+year, rejects other years, episodes and other titles", () => {
  expect(matches({ item: movie }, rel("Harbor.Lights.2017.1080p.WEB"))).toBe(true);
  expect(matches({ item: movie }, rel("Harbor.Lights.2009.1080p.WEB"))).toBe(false);
  expect(matches({ item: movie }, rel("Harbor.Lights.S01E01.1080p.WEB"))).toBe(false);
  expect(matches({ item: movie }, rel("Harbor.Nights.2017.1080p.WEB"))).toBe(false);
});

test("show season wants packs of that season, not its single episodes", () => {
  expect(matches({ item: show, season: 1 }, rel("Quiet.Signal.S01.1080p.WEB"))).toBe(true);
  expect(matches({ item: show, season: 1 }, rel("Quiet.Signal.S01E03.1080p.WEB"))).toBe(false);
  expect(matches({ item: show, season: 2 }, rel("Quiet.Signal.S01.1080p.WEB"))).toBe(false);
  expect(matches({ item: show, season: 1, episode: 3 }, rel("Quiet.Signal.S01E03.1080p.WEB"))).toBe(true);
  expect(matches({ item: show, season: 1, episode: 3 }, rel("Quiet.Signal.S01.1080p.WEB"))).toBe(false);
});

test("sequels and prefixed titles do not match", () => {
  expect(matches({ item: movie }, rel("Harbor.Lights.Reloaded.2017.1080p.WEB"))).toBe(false);
  expect(matches({ item: movie }, rel("Harbor.2017.1080p.WEB"))).toBe(false);
});

const indexer = (name: string, out: Release[] | string): Indexer => ({
  name,
  search: () => (typeof out === "string" ? errAsync(fail(name, out)) : okAsync(out)),
  test: () => Promise.resolve({ name, ok: true }),
});
const profile = BUILTINS.uhd;

test("findReleases reports each indexer: count, failure, or nothing for this title", async () => {
  const found = await findReleases({
    indexers: [
      indexer("good", [rel("Harbor.Lights.2017.2160p.WEB"), rel("Harbor.Nights.2017.1080p.WEB")]),
      indexer("down", "timeout"),
      indexer("empty", []),
    ],
    want: { item: movie },
    profile,
    minutes: 100,
  });
  expect(found.isOk()).toBe(true);
  const { scored, outcomes } = found._unsafeUnwrap();
  expect(scored.map((s) => s.release.title)).toEqual(["Harbor.Lights.2017.2160p.WEB"]);
  expect(outcomes).toEqual([
    { indexer: "good", releases: 2, error: undefined },
    { indexer: "down", releases: 0, error: "timeout" },
    { indexer: "empty", releases: 0, error: undefined },
  ]);
});

test("findReleases with no indexers is empty, not an error", async () => {
  const found = await findReleases({ indexers: [], want: { item: movie }, profile, minutes: 100 });
  expect(found._unsafeUnwrap()).toEqual({ scored: [], outcomes: [] });
});

test("a stream starts Matroska before other containers, then the most seeded, never a rejected release", () => {
  const scored = (title: string, seeders: number, score: number, rejected?: string): Scored => ({
    release: { indexer: "t", title, seeders },
    parsed: parseRelease(title),
    score,
    reasons: [],
    rejected,
  });
  const order = streamFirst([
    scored("Harbor.Lights.2017.1080p.WEB.x264.mp4", 900, 300),
    scored("Harbor.Lights.2017.1080p.WEB-MP4", 800, 300),
    scored("Harbor.Lights.2017.2160p.WEB.x265-AAA", 900, -1, "2160p not in profile"),
    scored("Harbor.Lights.2017.1080p.WEB.x264-BBB", 20, 290),
    scored("Harbor.Lights.2017.1080p.WEB.x264-CCC", 60, 250),
  ]).map((s) => s.release.title);
  expect(order).toEqual([
    "Harbor.Lights.2017.1080p.WEB.x264-CCC",
    "Harbor.Lights.2017.1080p.WEB.x264-BBB",
    "Harbor.Lights.2017.1080p.WEB.x264.mp4",
    "Harbor.Lights.2017.1080p.WEB-MP4",
    "Harbor.Lights.2017.2160p.WEB.x265-AAA",
  ]);
});
