import { describe, expect, test } from "bun:test";
import type { Parsed } from "@skoop/contract";
import { isSubtitle, isVideo, parseRelease, standaloneEpisode } from "./parse";

const cases: [string, Partial<Parsed>][] = [
  [
    "Harbor.Lights.2017.MULTI.1080p.BluRay.x264.AC3-GRP",
    { type: "movie", title: "Harbor Lights", year: 2017, source: "bluray", codec: "x264", group: "GRP" },
  ],
  [
    "Orbit Station 2049 (2017) 2160p H265 10 bit AC3 5.1 sub",
    { type: "movie", title: "Orbit Station 2049", year: 2017, resolution: "2160p", codec: "x265" },
  ],
  [
    "Tidewater - The Long Return (2022) Remux-2160p Proper",
    { type: "movie", title: "Tidewater - The Long Return", year: 2022, source: "remux", proper: true },
  ],
  ["Orbit.Station.2049.2017.2160p.H265", { type: "movie", title: "Orbit Station 2049", year: 2017 }],
  ["1961.2019.1080p.BluRay.x264", { type: "movie", title: "1961", year: 2019 }],
  [
    "Small.Town.Radio.2009.S03.Season.3.PROPER.1080p.BluRay.x264-grp",
    { type: "season-pack", title: "Small Town Radio", year: 2009, season: 3 },
  ],
  [
    "Small.Town.Radio.S04E01.1080p.BluRay.x264-GRP",
    { type: "episode", title: "Small Town Radio", season: 4, episodes: [1] },
  ],
  [
    "Quiet.Signal.S01E05.1080p.WEBRip.x265",
    { type: "episode", title: "Quiet Signal", episodes: [5], source: "web", codec: "x265" },
  ],
  ["Quiet.Signal.S01E01-E03.720p", { type: "episode", episodes: [1, 3], resolution: "720p" }],
  ["Night Courier (2014) (1080p BluRay x265 grp)", { type: "movie", title: "Night Courier", year: 2014 }],
  [
    "Paper.Kingdom.The.Last.Cartographer.2026.2160p.ATVP.WEB-DL",
    { type: "movie", title: "Paper Kingdom The Last Cartographer", year: 2026, source: "web" },
  ],
  [
    "Salt.Desert.Part.Two.2024.2160p.WEB-DL.DV.HDR10.DDP5.1.Atmos.H.265-GRP",
    { hdr: "dv+hdr", codec: "x265", group: "GRP" },
  ],
  ["Glass.Harbor.2023.1080p.HDTS.x264", { source: "cam" }],
  ["Glass.Harbor.2023.4K.UHD.BluRay", { resolution: "2160p" }],
  ["Quiet.Signal.S01E05.mkv", { type: "episode", episodes: [5] }],
  ["Some.Show.Name.720p.HDTV", { type: "unknown", title: "Some Show Name", resolution: "720p" }],
];

describe("parseRelease", () => {
  for (const [name, expected] of cases) {
    test(name, () => {
      const got = parseRelease(name);
      expect(got).toMatchObject(expected);
    });
  }
});

test("what macOS keeps beside a file on exFAT is neither a video nor a subtitle", () => {
  expect(["a/Film.mkv", "._odd/Film.mkv", "a/._Film.mkv", "._Film.mkv"].map(isVideo)).toEqual([
    true,
    true,
    false,
    false,
  ]);
  expect(["Film.en.srt", "._Film.en.srt"].map(isSubtitle)).toEqual([true, false]);
});

test("standaloneEpisode", () => {
  expect(standaloneEpisode("05.mkv")).toBe(5);
  expect(standaloneEpisode("Episode 12.mkv")).toBe(12);
  expect(standaloneEpisode("sample.mkv")).toBeUndefined();
});
