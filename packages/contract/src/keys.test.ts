import { expect, test } from "bun:test";
import { fillSpec, hideSpec, isHidden, keysIn } from "./keys";
import type { IndexerSpec } from "./settings";

const at = (url: string): IndexerSpec => ({ kind: "custom", url, format: "json", kinds: ["movie"], trackers: [] });

test.each([
  ["https://s.example/api?apikey=k&q={query}", ["k"], "https://s.example/api?apikey=***&q={query}"],
  ["https://s.example/rss/0a1b2c3d4e5f6a7b8c/{query}", ["0a1b2c3d4e5f6a7b8c"], "https://s.example/rss/***/{query}"],
  ["https://me:pw@s.example/s?q={query}", ["me:pw"], "https://***@s.example/s?q={query}"],
  ["https://s.example/s?u=9f8e7d6c5b4a39281706&q={query}", ["9f8e7d6c5b4a39281706"], undefined],
  ["https://s.example/search?keywords={query}&cat=2000&sort=seeders", [], undefined],
  ["udp://tracker.example:1337/announce", [], undefined],
])("the keys in %s", (url, keys, hidden) => {
  expect(keysIn(url)).toEqual(keys);
  const spec = at(url);
  const out = hideSpec(spec);
  if (hidden) expect(out.url).toBe(hidden);
  for (const k of keys) expect(JSON.stringify(out)).not.toContain(k);
  expect(isHidden(out)).toBe(keys.length > 0);
  expect(fillSpec(out, spec)).toEqual(spec);
});

test("an edit around a hidden key keeps it; a key typed in its place, or no saved one, does not", () => {
  const saved = at("https://s.example/api?apikey=old&q={query}");
  expect(fillSpec(at("https://new.example/api?cat=5&apikey=***&q={query}"), saved).url).toBe(
    "https://new.example/api?cat=5&apikey=old&q={query}",
  );
  expect(fillSpec(at("https://s.example/api?apikey=new&q={query}"), saved).url).toContain("apikey=new");
  expect(isHidden(fillSpec(at("https://s.example/api?passkey=***&q={query}"), saved))).toBe(true);
});

test("a Torznab key left empty is the saved one", () => {
  const saved = { kind: "torznab" as const, url: "https://s.example", api_key: "old" };
  expect(hideSpec(saved)).toEqual({ ...saved, api_key: "" });
  expect(fillSpec(hideSpec(saved), saved)).toEqual(saved);
  expect(fillSpec({ ...saved, api_key: "new" }, saved)).toMatchObject({ api_key: "new" });
});
