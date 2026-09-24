import { expect, test } from "bun:test";
import { left } from "./format";

test("left: seconds, minutes, then hours and minutes", () => {
  expect(left(40)).toBe("40s");
  expect(left(89)).toBe("89s");
  expect(left(90)).toBe("2m");
  expect(left(12 * 60)).toBe("12m");
  expect(left(2.3 * 3600)).toBe("2h 18m");
  expect(left(7200)).toBe("2h");
});
