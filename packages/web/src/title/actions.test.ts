import { expect, test } from "bun:test";
import { type HeroFacts, heroActions } from "./actions";

const movie: HeroFacts = {
  kind: "movie",
  owned: false,
  starting: false,
  active: false,
  stalled: false,
  missing: 0,
  notOut: false,
  streams: false,
  ways: 0,
  partway: false,
  file: false,
  canDownload: true,
  canFollow: true,
};
const series: HeroFacts = { ...movie, kind: "series" };
const onDisk: Partial<HeroFacts> = { owned: true, first: "builtin", ways: 1, file: true, watched: false };

test.each<[string, Partial<HeroFacts>, ReturnType<typeof heroActions>]>([
  ["catalogue movie", {}, { primary: "add", secondary: undefined, lead: ["choose"] }],
  ["catalogue movie that streams", { streams: true }, { primary: "play-now", secondary: "add", lead: ["choose"] }],
  ["movie asked for", { streams: true, starting: true }, { primary: "starting", secondary: undefined, lead: [] }],
  ["downloading movie", { active: true }, { primary: "downloading", secondary: undefined, lead: ["choose"] }],
  ["stalled movie", { active: true, stalled: true }, { primary: "waiting", secondary: undefined, lead: ["choose"] }],
  ["movie on disk", onDisk, { primary: "play", secondary: "mark-watched", lead: ["file"] }],
  [
    "movie partway, with a server too",
    { ...onDisk, partway: true, ways: 2 },
    { primary: "play", secondary: "mark-watched", lead: ["players", "restart", "file"] },
  ],
  ["watched movie", { ...onDisk, watched: true }, { primary: "play", secondary: "watched", lead: ["file"] }],
  ["movie not out yet", { notOut: true }, { primary: "notify", secondary: undefined, lead: [] }],
  [
    "movie not out yet, followed",
    { notOut: true, follow: "active" },
    { primary: undefined, secondary: undefined, lead: [] },
  ],
  [
    "catalogue movie, viewer",
    { canDownload: false, canFollow: false },
    { primary: undefined, secondary: undefined, lead: [] },
  ],
  [
    "movie on disk, viewer",
    { ...onDisk, canDownload: false, canFollow: false },
    { primary: "play", secondary: "mark-watched", lead: ["file"] },
  ],
])("%s", (_, facts, want) => expect(heroActions({ ...movie, ...facts })).toEqual(want));

test.each<[string, Partial<HeroFacts>, ReturnType<typeof heroActions>]>([
  ["catalogue series", { missing: 6 }, { primary: "add", secondary: "follow", lead: [] }],
  [
    "catalogue series that streams",
    { missing: 6, streams: true },
    { primary: "play-now", secondary: "follow", lead: ["missing"] },
  ],
  [
    "series downloading",
    { missing: 3, active: true },
    { primary: "downloading", secondary: "follow", lead: ["missing"] },
  ],
  [
    "followed series partway, an episode unaired",
    { ...onDisk, partway: true, follow: "active" },
    { primary: "play", secondary: "following", lead: ["restart"] },
  ],
  ["paused series", { ...onDisk, follow: "paused" }, { primary: "play", secondary: "follow", lead: [] }],
  [
    "series with episodes missing",
    { ...onDisk, missing: 2 },
    { primary: "play", secondary: "follow", lead: ["missing"] },
  ],
  [
    "catalogue series, viewer",
    { missing: 6, streams: true, canDownload: false, canFollow: false },
    { primary: undefined, secondary: undefined, lead: [] },
  ],
])("%s", (_, facts, want) => expect(heroActions({ ...series, ...facts })).toEqual(want));
