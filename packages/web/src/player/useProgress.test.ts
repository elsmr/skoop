import { expect, test } from "bun:test";
import { reportAt } from "./useProgress";

const credits = { kind: "credits", start: 660, source: "chapter", confirmed: true } as const;

test("a place before the credits is a position, however it is left", () => {
  expect(reportAt([credits], 138, 720, false)).toEqual({ position: 138, duration: 720 });
  expect(reportAt([], 138, 0, false)).toEqual({ position: 138, duration: undefined });
});

test("the credits and the end are watched", () => {
  expect(reportAt([credits], 661, 720, false)).toEqual({ watched: true });
  expect(reportAt([], 720, 720, true)).toEqual({ watched: true });
});
