import { expect, test } from "bun:test";
import { coalesce, errAsync, fail, fromSafe, okAsync, pool, serialize } from "./result";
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

test("coalesce: overlapping calls share one run and one follow-up", async () => {
  const gates: (() => void)[] = [];
  const run = coalesce(() => fromSafe(new Promise<number>((resolve) => gates.push(() => resolve(gates.length)))));
  const [a, b, c] = [run(), run(), run()];
  expect(gates).toHaveLength(1);
  gates[0]?.();
  expect(await a).toBeOk(1);
  await Bun.sleep(0);
  expect(gates).toHaveLength(2);
  gates[1]?.();
  expect(await b).toBeOk(2);
  expect(await c).toBeOk(2);
  await Bun.sleep(0);
  expect(gates).toHaveLength(2);
});

test("serialize: one key runs one at a time, other keys do not wait", async () => {
  const gates: (() => void)[] = [];
  const started: string[] = [];
  const lane = serialize<number>();
  const run = (name: string) => () => {
    started.push(name);
    return fromSafe(new Promise<string>((resolve) => gates.push(() => resolve(name))));
  };
  const [a, b, c] = [lane(1, run("a")), lane(1, run("b")), lane(2, run("c"))];
  await Bun.sleep(0);
  expect(started).toEqual(["a", "c"]);
  gates[0]?.();
  expect(await a).toBeOk("a");
  await Bun.sleep(0);
  expect(started).toEqual(["a", "c", "b"]);
  gates[1]?.();
  gates[2]?.();
  expect(await b).toBeOk("b");
  expect(await c).toBeOk("c");
});
