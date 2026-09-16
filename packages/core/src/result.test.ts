import { expect, test } from "bun:test";
import { errAsync, fail, fromSafe, okAsync, pool } from "./result";
import "./test";

test("pool keeps order, caps concurrency, stops on failure", async () => {
  const seen: number[] = [];
  const inFlight = { now: 0, max: 0 };
  const slow = (x: number) =>
    fromSafe(
      (async () => {
        inFlight.now++;
        inFlight.max = Math.max(inFlight.max, inFlight.now);
        await Bun.sleep(x % 3 === 0 ? 15 : 2);
        inFlight.now--;
        seen.push(x);
        return x * 10;
      })(),
    );

  expect(await pool([0, 1, 2, 3, 4, 5, 6], 3, slow)).toBeOk([0, 10, 20, 30, 40, 50, 60]);
  expect(inFlight.max).toBe(3);
  expect(seen).not.toEqual([0, 1, 2, 3, 4, 5, 6]);

  expect(await pool([], 3, slow)).toBeOk([]);
  expect(await pool([1, 2, 3], 2, (x) => (x === 2 ? errAsync(fail("t", "boom")) : okAsync(x)))).toBeErr(
    expect.objectContaining({ message: "boom" }),
  );
});
