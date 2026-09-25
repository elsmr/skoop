import { expect, test } from "bun:test";
import { utilization } from "./telemetry";

test("utilization is CPU seconds per wall second since the previous read", () => {
  const cpu = [10, 10.5, 12.5];
  const clock = [0, 1000, 3000];
  const read = utilization(
    () => cpu.shift(),
    () => clock.shift() ?? 0,
  );
  expect(read()).toBe(0.5);
  expect(read()).toBe(1);
});

test("an unreadable total reports nothing rather than a jump", () => {
  const cpu = [1, undefined, 5];
  const clock = [0, 1000, 2000];
  const read = utilization(
    () => cpu.shift(),
    () => clock.shift() ?? 0,
  );
  expect(read()).toBeUndefined();
  expect(read()).toBeUndefined();
});
