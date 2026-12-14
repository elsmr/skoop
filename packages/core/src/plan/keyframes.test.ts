import { expect, test } from "bun:test";
import { keyframesPath, listable, segments } from "./keyframes";
import { posix } from "../test";

test("segments: 1 s GOPs group into 4 s, tail closes at duration", () => {
  const kf = Array.from({ length: 20 }, (_, i) => i);
  expect(segments({ times: kf }, 19.5)).toEqual([
    { start: 0, end: 4 },
    { start: 4, end: 8 },
    { start: 8, end: 12 },
    { start: 12, end: 16 },
    { start: 16, end: 19.5 },
  ]);
});

test("segments: long GOPs are never split, short tail is absorbed when duration equals last keyframe", () => {
  expect(segments({ times: [0, 2.5, 10, 12, 20] }, 20)).toEqual([
    { start: 0, end: 10 },
    { start: 10, end: 20 },
  ]);
  expect(segments({ times: [] }, 10)).toEqual([]);
});

test("segments: millisecond keyframe times exactly a target apart still close the run", () => {
  const kf = [0, 2.005, 4.005, 6.005, 8.005, 10.005, 12.005, 14.005, 16.005, 18.005];
  expect(segments({ times: kf }, 20).map((s) => s.start)).toEqual([0, 4.005, 8.005, 12.005, 16.005]);
});

test("listable: a segment is listed once the bytes reach the cluster two segments on; the last two need the whole file", () => {
  const kf = { times: [0, 4, 8, 12, 16], positions: [100, 600, 1200, 1800, 2400] };
  const segs = segments(kf, 20);
  expect(segs).toHaveLength(5);
  expect(listable(kf, segs, 0, 3000)).toBe(0);
  expect(listable(kf, segs, 1199, 3000)).toBe(0);
  expect(listable(kf, segs, 1200, 3000)).toBe(1);
  expect(listable(kf, segs, 2400, 3000)).toBe(3);
  expect(listable(kf, segs, 2999, 3000)).toBe(3);
  expect(listable(kf, segs, 3000, 3000)).toBe(5);
  expect(listable({ times: kf.times }, segs, 2999, 3000)).toBe(0);
});

test("keyframesPath: sibling of trickplay under .skoop", () => {
  expect(posix(keyframesPath("/lib/Movies/Coco (2017)/Coco (2017).mkv"))).toBe(
    "/lib/Movies/Coco (2017)/.skoop/Coco (2017).keyframes.json",
  );
});
