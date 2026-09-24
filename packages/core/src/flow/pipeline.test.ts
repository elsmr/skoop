import { afterEach, expect, setSystemTime, test } from "bun:test";
import { buildAdapters } from "../adapters";
import { parseConfig } from "../config";
import { openDb } from "../db";
import type { Episode, Metadata } from "@skoop/contract";
import { unwrap } from "../test";
import { pipeline } from "./pipeline";
import { okAsync } from "@skoop/std/result";

afterEach(() => setSystemTime());

test("a series' episode list is asked for again once the one in hand is minutes old", async () => {
  const config = unwrap(parseConfig({ library: { movies: "/m", series: "/s" } }));
  const listed: Episode[][] = [
    [{ season: 1, episode: 1 }],
    [
      { season: 1, episode: 1 },
      { season: 1, episode: 2 },
    ],
  ];
  const asked: number[] = [];
  const provider: Metadata = {
    name: "fake",
    kinds: ["series"],
    search: () => okAsync([]),
    get: () => okAsync(undefined),
    episodes: () => {
      asked.push(asked.length);
      return okAsync(listed[Math.min(asked.length - 1, 1)] ?? []);
    },
    test: () => Promise.resolve({ name: "fake", ok: true }),
  };
  const pl = pipeline(config, { ...buildAdapters(config), metadata: [provider] }, unwrap(openDb(":memory:")));
  expect(await pl.meta.episodes("tt0000002")).toBeOk(listed[0]);
  expect(await pl.meta.episodes("tt0000002")).toBeOk(listed[0]);
  expect(asked).toHaveLength(1);
  setSystemTime(new Date(Date.now() + 10 * 60_000));
  expect(await pl.meta.episodes("tt0000002")).toBeOk(listed[1]);
});
