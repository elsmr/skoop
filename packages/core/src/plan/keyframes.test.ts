import { expect, test } from "bun:test";
import { keyframesPath, segments } from "./keyframes";

test("segments: 1 s GOPs group into 6 s, tail closes at duration", () => {
  const kf = Array.from({ length: 20 }, (_, i) => i);
  expect(segments({ times: kf }, 19.5)).toEqual([
    { start: 0, end: 6 },
    { start: 6, end: 12 },
    { start: 12, end: 18 },
    { start: 18, end: 19.5 },
  ]);
});

test("segments: long GOPs are never split, short tail is absorbed when duration equals last keyframe", () => {
  expect(segments({ times: [0, 2.5, 10, 12, 20] }, 20)).toEqual([
    { start: 0, end: 10 },
    { start: 10, end: 20 },
  ]);
  expect(segments({ times: [] }, 10)).toEqual([]);
});

test("keyframesPath: sibling of trickplay under .skoop", () => {
  expect(keyframesPath("/lib/Movies/Coco (2017)/Coco (2017).mkv")).toBe(
    "/lib/Movies/Coco (2017)/.skoop/Coco (2017).keyframes.json",
  );
});
