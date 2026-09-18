import { describe, expect, test } from "bun:test";
import { blackRuns, decodeFrames, encodeFrames, fromChapters, merge, nearBlack, sharedRun } from "./skips";

const rand = (n: number, seed: number) => {
  let s = seed;
  return Uint32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s;
  });
};
const flipBits = (x: number, bits: number) => (x ^ ((1 << bits) - 1)) >>> 0;

describe("sharedRun", () => {
  const theme = rand(240, 7);
  test("finds the stretch two episodes share, wherever each has it", () => {
    const a = Uint32Array.from([...rand(1500, 1), ...theme, ...rand(700, 2)]);
    const b = Uint32Array.from([...rand(400, 3), ...theme.map((x) => flipBits(x, 3)), ...rand(1800, 4)]);
    expect(sharedRun(a, b, { minFrames: 80 })).toEqual({ a: [1500, 1740], b: [400, 640] });
  });
  test("survives a dropped frame or two inside the run", () => {
    const holed = theme.map((x, i) => (i === 100 || i === 101 ? 0xdeadbeef : x));
    const a = Uint32Array.from([...rand(500, 1), ...theme, ...rand(500, 2)]);
    const b = Uint32Array.from([...rand(300, 3), ...holed, ...rand(500, 4)]);
    expect(sharedRun(a, b, { minFrames: 80 })).toEqual({ a: [500, 740], b: [300, 540] });
  });
  test("nothing under the minimum, and nothing between unrelated audio", () => {
    const sting = rand(30, 9);
    const a = Uint32Array.from([...sting, ...rand(1000, 1)]);
    const b = Uint32Array.from([...sting, ...rand(1000, 2)]);
    expect(sharedRun(a, b, { minFrames: 80 })).toBeUndefined();
    expect(sharedRun(rand(1000, 5), rand(1000, 6), { minFrames: 80 })).toBeUndefined();
  });
});

test("frames round-trip through the sidecar encoding", () => {
  const f = rand(100, 3);
  expect(decodeFrames(encodeFrames(f))).toEqual(f);
});

test("chapters: only ones named for what they are", () => {
  expect(
    fromChapters([
      { start: 0, end: 90, title: "Chapter 1" },
      { start: 90, end: 150, title: "Opening Credits" },
      { start: 150, end: 2380, title: "Chapter 3" },
      { start: 2380, end: 2500, title: "Credits" },
    ]),
  ).toEqual([
    { kind: "intro", start: 90, end: 150, source: "chapter", confirmed: true },
    { kind: "credits", start: 2380, end: 2500, source: "chapter", confirmed: true },
  ]);
  expect(fromChapters([{ start: 0, end: 10 }])).toEqual([]);
});

test("black runs from ffmpeg's log, offset to the seek point", () => {
  const log = "[blackdetect @ 0x1] black_start:14.968 black_end:30.025 black_duration:15.057\n";
  expect(blackRuns(log, 2372)).toEqual([[2386.968, 2402.025]]);
  expect(nearBlack(blackRuns(log, 2372), 2387)).toBe(true);
  expect(nearBlack(blackRuns(log, 2372), 2360)).toBe(false);
});

test("merge keeps one per kind, confirmed over not, the file's own word over the crowd's", () => {
  expect(
    merge([
      { kind: "credits", start: 2387, source: "crowd", confirmed: true },
      { kind: "credits", start: 2395, source: "chapter", confirmed: true },
      { kind: "intro", start: 0, end: 30, source: "crowd", confirmed: false },
    ]),
  ).toEqual([
    { kind: "intro", start: 0, end: 30, source: "crowd", confirmed: false },
    { kind: "credits", start: 2395, source: "chapter", confirmed: true },
  ]);
});

test("merge drops an intro shorter than a network ident", () => {
  expect(merge([{ kind: "intro", start: 0, end: 7, source: "crowd", confirmed: true }])).toEqual([]);
});
