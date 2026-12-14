import { expect, test } from "bun:test";
import type { TorrentReader } from "@skoop/contract";
import { okAsync } from "@skoop/std/result";
import { rangeResponse } from "./loopback";

const reader = (bytes: number[]): TorrentReader => ({
  size: bytes.length,
  read: (o, n) => okAsync(new Uint8Array(bytes.slice(o, o + n))),
  close: () => Promise.resolve(),
});

test("rangeResponse: a range that ends before it starts is ignored, and an empty file is 200 without a range", async () => {
  const backwards = rangeResponse(reader([0, 1, 2, 3, 4, 5, 6]), "bytes=5-3");
  expect([backwards.status, backwards.headers.get("content-range")]).toEqual([200, null]);
  expect([...(await backwards.bytes())]).toEqual([0, 1, 2, 3, 4, 5, 6]);

  const empty = rangeResponse(reader([]), null);
  expect(empty.status).toBe(200);
  expect((await empty.bytes()).length).toBe(0);

  const past = rangeResponse(reader([0, 1]), "bytes=2-");
  expect([past.status, past.headers.get("content-range")]).toEqual([416, "bytes */2"]);
});
