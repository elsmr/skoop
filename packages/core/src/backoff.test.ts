import { expect, test } from "bun:test";
import { backoff } from "./backoff";

const o = { baseMs: 100, maxMs: 1000 };

test("doubles per attempt, spread over half to one and a half of the step", () => {
  for (const n of [0, 1, 2]) {
    const step = 100 * 2 ** n;
    for (let i = 0; i < 100; i++) {
      const w = backoff(n, o);
      expect(w).toBeGreaterThanOrEqual(step / 2);
      expect(w).toBeLessThan(step * 1.5);
    }
  }
});

test("never exceeds the cap", () => {
  for (let n = 3; n < 20; n++) expect(backoff(n, o)).toBeLessThanOrEqual(1000);
  expect(backoff(20, o)).toBe(1000);
});
