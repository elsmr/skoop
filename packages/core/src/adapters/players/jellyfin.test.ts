import { expect, test } from "bun:test";
import type { ImdbId } from "@skoop/contract";
import { toProgress } from "./jellyfin";
import "../../test";

const S = 10_000_000;
const tt1: ImdbId = "tt0000001";
const tt2: ImdbId = "tt0000002";

test("toProgress: movie partway keeps position, episode keyed from its series, no imdb skipped", () => {
  const rows = toProgress(
    [
      {
        Id: "m",
        Type: "Movie",
        ProviderIds: { Imdb: "TT0000001" },
        RunTimeTicks: 7200 * S,
        UserData: { PlaybackPositionTicks: 1300 * S, Played: false, LastPlayedDate: "2026-03-12T20:15:33.1234567Z" },
      },
      {
        Id: "e",
        Type: "Episode",
        SeriesId: "s",
        ProviderIds: { Imdb: "tt9999999" },
        ParentIndexNumber: 1,
        IndexNumber: 2,
        UserData: { PlaybackPositionTicks: 0, Played: true },
      },
      { Id: "x", Type: "Movie", UserData: { Played: true } },
    ],
    new Map([["s", tt2]]),
  );
  expect(rows).toEqual([
    {
      imdbId: tt1,
      key: "movie",
      position: 1300,
      duration: 7200,
      watched: false,
      updatedAt: Temporal.Instant.from("2026-03-12T20:15:33.1234567Z"),
    },
    { imdbId: tt2, key: "S01E02", position: 0, duration: undefined, watched: true, updatedAt: undefined },
  ]);
});

test("toProgress: a played title being rewatched is partway, not watched", () => {
  const [row] = toProgress(
    [
      {
        Id: "m",
        Type: "Movie",
        ProviderIds: { Imdb: "tt0000001" },
        UserData: { PlaybackPositionTicks: 40 * S, Played: true },
      },
    ],
    new Map(),
  );
  expect(row).toMatchObject({ position: 40, watched: false });
});
