import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  align,
  cuesOf,
  type Interval,
  looks,
  nudgeTiming,
  readTiming,
  soundsOf,
  speechFrom,
  timingPath,
  untimed,
} from "./timing";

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
const scaled = (xs: Interval[], by: number): Interval[] => xs.map(([a, b]) => [a * by, b * by]);

describe("align", () => {
  const speech = dialogue(480, 1);
  test("recovers a positive and a negative offset to the sample", () => {
    for (const by of [12.34, -3.5]) {
      const { offset, rate, confidence } = align(speech, shifted(speech, -by), 480);
      expect(offset).toBeCloseTo(by, 2);
      expect(rate).toBe(1);
      expect(confidence).toBeGreaterThan(0.3);
    }
  });
  test("recovers a 24 fps track played at 23.976, and PAL speed-up", () => {
    for (const r of [24 / 23.976, 25 / 24]) {
      const { offset, rate } = align(speech, shifted(scaled(speech, r), -2), 480);
      expect(rate).toBeCloseTo(1 / r, 6);
      expect(offset).toBeCloseTo(2 / r, 1);
    }
  });
  test("survives cues the audio lacks and speech the cues lack", () => {
    const partial = shifted(speech, -7).filter((_, i) => i % 3 !== 0);
    const noisy = [...partial, ...dialogue(480, 9).filter((_, i) => i % 4 === 0)];
    expect(align(speech, noisy, 480).offset).toBeCloseTo(7, 2);
  });
  test("finds the middle when music widens every speech run, at rate 1 though nearby rates fit as well", () => {
    const lines = dialogue(480, 3);
    const blobby = lines.map(([a, b]): Interval => [a - 1.5, b + 1.5]);
    const { offset, rate, confidence } = align(blobby, shifted(lines, -7), 480);
    expect(rate).toBe(1);
    expect(offset).toBeCloseTo(7, 2);
    expect(confidence).toBeGreaterThan(0.1);
  });
  test("unrelated timings score low", () => {
    const { confidence } = align(speech, dialogue(480, 2), 480);
    expect(confidence).toBeLessThan(0.1);
  });
});

describe("speechFrom", () => {
  const line = (t: number, m: number) =>
    `[Parsed_ebur128_0 @ 0x1] t: ${t.toFixed(1)}  TARGET:-23 LUFS    M:${m.toFixed(1)} S:-30.0     I: -25.0 LUFS       LRA:   5.0 LU`;
  test("the loudest frames are speech; short gaps close, blips drop", () => {
    const quiet = -45;
    const loud = -20;
    // 10 s: loud 1.0–5.5 with a 0.2 s dip, a lone loud blip at 8.0, quiet elsewhere.
    const frames = Array.from({ length: 100 }, (_, i) => {
      const t = Math.round(i + 1) / 10;
      const m = (t > 1 && t <= 5.5 && !(t > 2.9 && t <= 3.1)) || t === 8 ? loud : quiet;
      return line(t, m);
    });
    expect(speechFrom(frames.join("\n"))).toEqual([[1, 5.5]]);
  });
  test("silence-only logs give nothing", () => {
    expect(speechFrom([line(0.1, -120.7), line(0.2, -120.7)].join("\n"))).toEqual([]);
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

describe("soundsOf", () => {
  test("counts cues that describe a sound, not ones that merely use brackets or parentheses", () => {
    const srt = [
      "1\n00:00:01,000 --> 00:00:02,000\n[David] And that is Elysium.",
      "2\n00:00:03,000 --> 00:00:04,000\n(DOOR SLAMS)",
      "3\n00:00:05,000 --> 00:00:06,000\nWhat (exactly) do you mean?",
      "4\n00:00:07,000 --> 00:00:08,000\nIt's beautiful.",
    ].join("\n\n");
    expect(soundsOf(srt)).toBe(2);
    expect(
      soundsOf(
        "[Events]\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,[laughs]\nDialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,Hi\n",
      ),
    ).toBe(1);
  });
});

describe("looks", () => {
  // Mythic Quest S04E10: three embedded tracks tagged only "eng".
  const forced = { cues: 40, sounds: 0 };
  const plain = { cues: 450, sounds: 0 };
  const sdh = { cues: 498, sounds: 111 };
  const all = [forced, plain, sdh];

  test("tells forced, plain and SDH apart by what they hold", () => {
    expect(looks(forced, all)).toEqual({ forced: true, sdh: false });
    expect(looks(plain, all)).toEqual({ forced: false, sdh: false });
    expect(looks(sdh, all)).toEqual({ forced: false, sdh: true });
  });

  test("guesses nothing about a track that was not counted", () => {
    expect(looks(undefined, all)).toEqual({ forced: false, sdh: false });
    expect(looks({ cues: undefined }, [{ cues: undefined }])).toEqual({ forced: false, sdh: false });
  });
});

describe("nudgeTiming", () => {
  test("a nudge before the enricher ran survives it, and zero clears it", async () => {
    const root = await mkdtemp(join(tmpdir(), "skoop-"));
    const video = join(root, "film.mkv");
    await Bun.write(video, "x");
    await mkdir(join(root, ".skoop"));
    expect((await nudgeTiming(video, "e2", 1.5))._unsafeUnwrap().manual).toEqual({ e2: 1.5 });
    expect((await readTiming(video))._unsafeUnwrap()?.speech).toEqual([]);
    const have = (await readTiming(video))._unsafeUnwrap();
    // What the enricher writes: measured tracks in, the nudge carried over.
    await Bun.write(
      timingPath(video),
      JSON.stringify({ ...have, speech: [[0, 1]], tracks: { e2: { offset: 0.2, rate: 1, confidence: 1 } } }),
    );
    expect((await nudgeTiming(video, "s0", -0.5))._unsafeUnwrap().manual).toEqual({ e2: 1.5, s0: -0.5 });
    expect((await nudgeTiming(video, "e2", 0))._unsafeUnwrap()).toMatchObject({
      manual: { s0: -0.5 },
      tracks: { e2: { offset: 0.2 } },
    });
  });
});

test("untimed: a new track, one timed before cues were counted, and a sidecar replaced under the same name", () => {
  const timed = { offset: 0, rate: 1, confidence: 0.9, cues: 900 };
  const have = {
    duration: 3000,
    speech: [],
    tracks: {
      "x.en.srt": { ...timed, source: "39671:1" },
      e3: timed,
      "x.de.srt": { offset: 0, rate: 1, confidence: 0.9 },
    },
    size: 1,
    mtimeMs: 1,
  };
  const keys = (ts: { key: string; source?: string }[]) => untimed(ts, have).map((t) => t.key);
  expect(keys([{ key: "x.en.srt", source: "39671:1" }, { key: "e3" }])).toEqual([]);
  expect(keys([{ key: "x.en.srt", source: "52201:2" }])).toEqual(["x.en.srt"]);
  expect(
    keys([
      { key: "x.de.srt", source: "10:1" },
      { key: "x.fr.srt", source: "10:1" },
    ]),
  ).toEqual(["x.de.srt", "x.fr.srt"]);
  expect(untimed([{ key: "e3" }], undefined).map((t) => t.key)).toEqual(["e3"]);
});
