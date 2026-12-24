import { expect, test } from "bun:test";
import { distance, dragged, press, segments, stepAfter, targetOf } from "./skip";

test("a press is ten seconds, and grows to thirty and sixty while held", () => {
  expect([0, 1400, 1401, 3000, 3001].map(stepAfter)).toEqual([10, 10, 30, 30, 60]);
});

test("presses add up from where the skip began, and the opposite direction subtracts", () => {
  const one = press(undefined, 100, 10, 1000);
  const two = press(one, 999, 10, 1000);
  expect(two).toEqual({ origin: 100, total: 20, dir: 1, n: 2, stuck: false });
  expect(targetOf(press(two, 0, -30, 1000))).toBe(90);
});

test("a skip stops at both ends, and says when it can go no further", () => {
  const back = press(undefined, 4, -10, 1000);
  expect(back).toMatchObject({ total: -4, stuck: false });
  expect(press(back, 0, -10, 1000)).toMatchObject({ total: -4, stuck: true });
  expect(press(undefined, 0, -10, 1000)).toMatchObject({ total: 0, stuck: true });
  expect(press(undefined, 995, 10, 1000)).toMatchObject({ total: 5, stuck: false });
});

test("past the front already, a skip forward stays put rather than jumping back", () => {
  expect(press(undefined, 1002, 10, 1000)).toMatchObject({ total: 0, stuck: true });
});

test("a drag is measured from where it began", () => {
  const a = dragged(undefined, 100, 400, 1000);
  expect(a).toMatchObject({ origin: 100, total: 300, dir: 1, drag: true });
  expect(dragged(a, 0, 350, 1000)).toMatchObject({ origin: 100, total: 250, dir: -1 });
});

test("the distance is seconds up to 100, a clock from there, and nothing at zero", () => {
  expect([30, -20, 99, 100, 130, -3700, 0, 0.4].map(distance)).toEqual([
    "+30s",
    "−20s",
    "+99s",
    "+1:40",
    "+2:10",
    "−1:01:40",
    undefined,
    undefined,
  ]);
});

test("the bar is cut at the intro and the credits", () => {
  const skip = (kind: "intro" | "credits", start: number, end?: number) =>
    ({ kind, start, end, source: "chapter", confirmed: true }) as const;
  const cuts = (...s: Parameters<typeof segments>[0]) => segments(s, 1000).map((x) => [x.from, x.to]);
  expect(cuts()).toEqual([[0, 1000]]);
  expect(cuts(skip("credits", 900), skip("intro", 60, 130))).toEqual([
    [0, 60],
    [60, 130],
    [130, 900],
    [900, 1000],
  ]);
  expect(cuts(skip("intro", 0, 60))).toEqual([
    [0, 60],
    [60, 1000],
  ]);
  // Longer than the file, or overlapping: the bar stays whole there.
  expect(cuts(skip("intro", 0, 1200))).toEqual([[0, 1000]]);
  expect(cuts(skip("intro", 60, 130), skip("credits", 100))).toEqual([
    [0, 60],
    [60, 130],
    [130, 1000],
  ]);
});
