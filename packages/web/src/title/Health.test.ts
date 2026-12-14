/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields health reads */
import { expect, test } from "bun:test";
import { health } from "./Health";
import type { MediaFile } from "@skoop/contract";

const file = (o: Partial<MediaFile>) =>
  ({ key: "movie", indexed: true, trickplay: false, skips: [], subtitles: [], ...o }) as MediaFile;
const lines = (files: MediaFile[], o: Partial<Parameters<typeof health>[0]> = {}) =>
  health({ files, indexing: [], pending: [], enrichers: new Set(), wanted: [], ...o }).map((l) => l.status);

test("health reads playback as ok once indexed and bad when indexing failed", () => {
  expect(lines([file({})])[0]).toBe("ok");
  expect(lines([file({ indexed: false })])[0]).toBe("busy");
  expect(
    lines([file({ indexed: false })], {
      indexing: [{ imdbId: "tt1", episodeKey: null, name: "movie.mkv", state: "failed", error: "x" }] as Parameters<
        typeof health
      >[0]["indexing"],
    })[0],
  ).toBe("bad");
});

test("health reads playback as busy while a file still downloading has not got its first seconds", () => {
  expect(lines([file({}), file({ key: "S01E02", downloading: { downloaded: 0, ready: false } })])[0]).toBe("busy");
  expect(lines([file({ downloading: { downloaded: 9, ready: true } })])[0]).toBe("ok");
});

test("health lists an enricher only when the daemon runs it", () => {
  expect(lines([file({})])).toHaveLength(3);
  expect(lines([file({})], { enrichers: new Set(["trickplay", "skips"]) })).toHaveLength(5);
});
