/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields the card reads */
import { expect, test } from "bun:test";
import type { CardTitle, DownloadRow, SearchHit, WatchState } from "@skoop/contract";
import { artOf, cardView, metaOf } from "./card";
import type { Title } from "./model";

const item = {
  imdbId: "tt1",
  kind: "movie",
  title: "Harbor Lights",
  year: 2010,
  runtimeMin: 112,
  thumb: "thumb.jpg",
  backdrop: "backdrop.jpg",
  poster: "poster.jpg",
  ratings: { imdb: 7.4 },
} as CardTitle;
const movie: Title = {
  imdbId: "tt1",
  kind: "movie",
  title: "Harbor Lights",
  year: 2010,
  poster: "poster.jpg",
  item,
  onDisk: true,
  pending: false,
  downloads: [],
  follows: [],
  indexing: [],
};
const show: Title = {
  ...movie,
  imdbId: "tt2",
  kind: "series",
  title: "Quiet Signal",
  year: 2019,
  item: { ...item, imdbId: "tt2", kind: "series", year: 2019, status: "ended", runtimeMin: undefined },
  episodes: { seasons: 2, latestAired: "2021-05-01", firstOwned: "S01E01" } as Title["episodes"],
};
const watch = (rows: Partial<WatchState["rows"][number]>[], next: Record<string, string> = {}) =>
  ({ rows, next, resume: [] }) as unknown as WatchState;
const none = { resume: false, direct: true, episodeTitle: undefined, ratings: undefined };

test("a card and a list row take a title's thumb first, the spotlight its backdrop, the poster last", () => {
  expect(artOf(movie)).toBe("thumb.jpg");
  expect(artOf(movie, "backdrop")).toBe("backdrop.jpg");
  expect(artOf({ ...movie, item: { ...item, thumb: undefined } })).toBe("backdrop.jpg");
  expect(artOf({ ...movie, item: undefined })).toBe("poster.jpg");
});

test("a movie's meta is its year and runtime, a show's its years and seasons", () => {
  expect(metaOf(movie)).toEqual(["2010", "1h 52m"]);
  expect(metaOf(show)).toEqual(["2019–2021", "2 seasons"]);
});

test("a catalogue hit reads like the library card of the same title", () => {
  const hit = { ...item, inLibrary: false } as SearchHit;
  expect(metaOf({ kind: hit.kind, year: hit.year, item: hit })).toEqual(metaOf(movie));
  expect(artOf({ poster: hit.poster, item: hit })).toBe(artOf(movie));
});

test("a Continue watching card names the episode instead of the years", () => {
  const v = cardView(show, watch([], { tt2: "S01E03" }), { ...none, resume: true, episodeTitle: "The Long Night" });
  expect(v.meta).toEqual(["S1 E3", "The Long Night"]);
  expect(cardView(movie, undefined, { ...none, resume: true }).meta).toEqual(metaOf(movie));
  expect(v.extra).toStartWith("2019, Series");
});

test("a card says what it is after its caption, and its IMDb score only when the user shows IMDb", () => {
  const v = cardView(movie, undefined, { ...none, ratings: ["imdb"] });
  expect(v.extra).toBe("Movie, In library");
  expect(v.imdb).toBe(7.4);
  expect(cardView(movie, undefined, { ...none, ratings: ["tmdb"] }).imdb).toBeUndefined();
});

const job = (torrent: object, progressAt = "2000-01-01T00:00:00Z") =>
  ({
    id: 1,
    imdbId: "tt1",
    state: "downloading",
    episodeKey: null,
    quality: { resolution: "1080p" },
    progressAt,
    createdAt: progressAt,
    torrent: { progress: 0, rateDown: 0, sizeBytes: 100, files: [], ...torrent },
  }) as unknown as DownloadRow;

test("a download with no peers greys its card, has no tag and says it waits for peers", () => {
  const v = cardView({ ...movie, onDisk: false, downloads: [job({})] }, undefined, none);
  expect(v.stalled).toBe(true);
  expect(v.incoming).toBe(true);
  expect(v.tag).toBeUndefined();
  expect(v.meta).toEqual(["Waiting for peers"]);
});

test("a download shows its progress along the art and its state under the title, not in a tag", () => {
  const now = new Date().toISOString();
  const v = cardView(
    { ...movie, onDisk: false, downloads: [job({ progress: 0.42, rateDown: 1e6 }, now)] },
    undefined,
    none,
  );
  expect(v.tag).toBeUndefined();
  expect(v.progress).toBe(0.42);
  expect(v.meta).toEqual(["Downloading", "42%"]);
});

test("a season pack downloading says how many of its episodes are ready", () => {
  const files = [1, 2, 3].map((n) => ({ key: `S01E0${n}`, bytes: 10, doneBytes: n === 3 ? 4 : 10 }));
  const now = new Date().toISOString();
  const pack = { ...job({ progress: 0.8, rateDown: 1e6, files }, now), episodeKey: "S01" } as DownloadRow;
  const v = cardView({ ...show, downloads: [pack] }, undefined, none);
  expect(v.tag).toBeUndefined();
  expect(v.meta).toEqual(["2 of 3 ready"]);
});

test("a show with something watched and nothing next is done", () => {
  const v = cardView(show, watch([{ imdbId: "tt2", key: "S01E01", watched: true }]), none);
  expect(v.seriesDone).toBe(true);
  expect(v.watched).toBe(true);
  expect(v.tag).toBeUndefined();
});

test("a show with an episode out this week carries no tag", () => {
  const fresh = {
    ...show,
    episodes: { ...show.episodes, latestAired: new Date().toISOString().slice(0, 10) },
  } as Title;
  expect(cardView(fresh, undefined, none).tag).toBeUndefined();
});

test("a title asked for says Starting until its download is there", () => {
  expect(cardView({ ...movie, onDisk: false }, undefined, { ...none, starting: true }).meta).toEqual(["Starting"]);
});
