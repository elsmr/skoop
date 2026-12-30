import { expect, test } from "bun:test";
import { byAiring, episodeInWords, left, shortKey, size } from "./format";

test("left: seconds, minutes, then hours and minutes", () => {
  expect(left(40)).toBe("40s");
  expect(left(89)).toBe("89s");
  expect(left(90)).toBe("2m");
  expect(left(12 * 60)).toBe("12m");
  expect(left(2.3 * 3600)).toBe("2h 18m");
  expect(left(7200)).toBe("2h");
});

test("size: bytes in the unit that keeps the number readable", () => {
  expect(size(undefined)).toBe("");
  expect(size(0)).toBe("0 bytes");
  expect(size(512)).toBe("512 bytes");
  expect(size(4_200)).toBe("4.2 kB");
  expect(size(734_000_000)).toBe("734 MB");
  expect(size(1_440_000_000)).toBe("1.4 GB");
  expect(size(2.5e12)).toBe("2.5 TB");
  expect(size(4e15)).toBe("4,000 TB");
});

test("shortKey: an episode as the TV writes it, anything else as is", () => {
  expect(shortKey("S01E03")).toBe("S1 E3");
  expect(shortKey("S12E104")).toBe("S12 E104");
  expect(shortKey("S01")).toBe("S1");
  expect(shortKey("S00E03")).toBe("S0 E3");
  expect(shortKey("movie")).toBe("movie");
});

test("episodeInWords: season and episode, a special by its own number, and no title that only repeats it", () => {
  expect(episodeInWords("S02E05", "The Long Way Down")).toBe("season 2, episode 5, The Long Way Down");
  expect(episodeInWords("S02E05", "Episode 5")).toBe("season 2, episode 5");
  expect(episodeInWords("S00E03")).toBe("special 3");
});

test("byAiring: seasons in order, specials after them", () => {
  expect(["S00E01", "S02E01", "S01E10", "S01E02"].toSorted(byAiring)).toEqual(["S01E02", "S01E10", "S02E01", "S00E01"]);
});
