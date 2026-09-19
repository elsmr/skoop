import { describe, expect, test } from "bun:test";
import { align, cuesOf, type Interval, speechFrom } from "./timing";

// Dialogue-shaped: lines of 1–4 s with gaps of 0.3–6 s, seeded.
const dialogue = (duration: number, seed: number): Interval[] => {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
  const out: Interval[] = [];
  for (let t = 5 + rnd() * 20; t < duration - 5;) {
    const len = 1 + rnd() * 3;
    out.push([t, t + len]);
    t += len + 0.3 + rnd() * 5.7;
  }
  return out;
};
const shifted = (xs: Interval[], by: number): Interval[] => xs.map(([a, b]) => [a + by, b + by]);

describe("align", () => {
  const speech = dialogue(5400, 1);
  test("recovers a positive and a negative offset to the sample", () => {
    for (const by of [12.34, -3.5]) {
      const { offset, confidence } = align(speech, shifted(speech, -by), 5400);
      expect(offset).toBeCloseTo(by, 2);
      expect(confidence).toBeGreaterThan(0.3);
    }
  });
  test("survives cues the audio lacks and speech the cues lack", () => {
    const partial = shifted(speech, -7).filter((_, i) => i % 3 !== 0);
    const noisy = [...partial, ...dialogue(5400, 9).filter((_, i) => i % 4 === 0)];
    expect(align(speech, noisy, 5400).offset).toBeCloseTo(7, 2);
  });
  test("finds the middle when music widens every speech run", () => {
    const blobby = speech.map(([a, b]): Interval => [a - 1.5, b + 1.5]);
    const { offset, confidence } = align(blobby, shifted(speech, -7), 5400);
    expect(offset).toBeCloseTo(7, 2);
    expect(confidence).toBeGreaterThan(0.1);
  });
  test("unrelated timings score low", () => {
    const { confidence } = align(speech, dialogue(5400, 2), 5400);
    expect(confidence).toBeLessThan(0.1);
  });
});

describe("speechFrom", () => {
  test("is the complement of the silences, closing a trailing one at the end", () => {
    const log = [
      "[silencedetect @ 0x1] silence_start: 0",
      "[silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.5",
      "[silencedetect @ 0x1] silence_start: 10.25",
      "[silencedetect @ 0x1] silence_end: 12 | silence_duration: 1.75",
      "[silencedetect @ 0x1] silence_start: 29",
    ].join("\n");
    expect(speechFrom(log, 30)).toEqual([
      [1.5, 10.25],
      [12, 29],
    ]);
    expect(speechFrom("", 30)).toEqual([[0, 30]]);
  });
});

describe("cuesOf", () => {
  test("reads SRT, WebVTT and ASS timings", () => {
    expect(cuesOf("1\n00:00:01,500 --> 00:00:03,000\nHi\n\n2\n01:00:00,000 --> 01:00:02,250\nBye\n")).toEqual([
      [1.5, 3],
      [3600, 3602.25],
    ]);
    expect(cuesOf("WEBVTT\n\n00:00:01.500 --> 00:00:03.000 line:10%\nHi\n")).toEqual([[1.5, 3]]);
    expect(cuesOf("[Events]\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,Hi\n")).toEqual([[1.5, 3]]);
  });
});
