import { expect, test } from "bun:test";
import { css, pickArtColour } from "./art";

const image = (...runs: [count: number, rgb: [number, number, number]][]) =>
  runs.flatMap(([n, rgb]) => Array.from({ length: n }, () => [...rgb, 255]).flat());

test("a vivid patch outweighs a larger grey one", () => {
  const c = pickArtColour(image([80, [120, 120, 125]], [20, [230, 140, 30]]));
  expect(c.h).toBeGreaterThan(50);
  expect(c.h).toBeLessThan(80);
  expect(c.c).toBeGreaterThan(0.1);
});

test("a dark picture still gives a colour light enough to spill", () => {
  const c = pickArtColour(image([100, [20, 40, 90]]));
  expect(c.l).toBe(0.62);
  expect(c.h).toBeGreaterThan(240);
  expect(c.h).toBeLessThan(280);
});

test("chroma is capped so the spill never shouts", () => {
  expect(pickArtColour(image([100, [255, 0, 0]])).c).toBe(0.15);
});

test("a grey or blank picture is neutral", () => {
  expect(pickArtColour(image([100, [128, 128, 128]])).c).toBe(0);
  expect(pickArtColour([]).c).toBe(0);
  expect(css(pickArtColour(image([100, [0, 0, 0]])))).toBe("oklch(0.7 0 0)");
});
