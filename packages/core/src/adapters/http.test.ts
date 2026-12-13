import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { request } from "./http";
import "../test";

afterEach(() => mock.restore());

const sleeps = () => spyOn(Bun, "sleep").mockImplementation(() => Promise.resolve());

const script = (responses: (() => Response | Error)[]) => {
  const calls: number[] = [];
  const fake = () => {
    calls.push(Date.now());
    const next = responses[Math.min(calls.length - 1, responses.length - 1)]?.() ?? new Error("no response scripted");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
  return calls;
};

test("retries 503 then succeeds", async () => {
  sleeps();
  const calls = script([() => new Response("", { status: 503 }), () => new Response("ok")]);
  const r = await request("t", "http://x/", { retries: 3 });
  expect(r.isOk()).toBe(true);
  expect(calls.length).toBe(2);
});

test("honours Retry-After seconds on 429", async () => {
  const sleep = sleeps();
  script([() => new Response("", { status: 429, headers: { "retry-after": "1" } }), () => new Response("ok")]);
  await request("t", "http://x/", { retries: 2 });
  expect(sleep.mock.calls).toEqual([[1000]]);
});

test("does not retry 404 or non-idempotent methods", async () => {
  const c404 = script([() => new Response("", { status: 404 })]);
  expect(await request("t", "http://x/")).toBeErr(expect.objectContaining({ message: expect.stringContaining("404") }));
  expect(c404.length).toBe(1);

  const cPost = script([() => new Response("", { status: 503 })]);
  await request("t", "http://x/", { method: "POST" });
  expect(cPost.length).toBe(1);
});

test("gives up after attempts on network errors", async () => {
  sleeps();
  const calls = script([() => new Error("ECONNRESET")]);
  const r = await request("t", "http://x/", { retries: 3 });
  expect(r.isErr()).toBe(true);
  expect(calls.length).toBe(3);
});
