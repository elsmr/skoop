import { expect, test } from "bun:test";
import { ahead } from "./useHold";

const at = (currentTime: number, ...ranges: [number, number][]) =>
  ahead({
    currentTime,
    buffered: { length: ranges.length, start: (i) => ranges[i]?.[0] ?? 0, end: (i) => ranges[i]?.[1] ?? 0 },
  });

test("a hole of a few frames does not end what is in hand, a longer one does", () => {
  expect(at(226, [165, 226.9], [227.1, 235])).toBe(9);
  expect(at(226, [165, 227], [229, 235])).toBe(1);
  expect(at(226, [226.4, 235])).toBe(9);
  expect(at(226, [20, 100])).toBe(0);
  expect(at(226)).toBe(0);
});
