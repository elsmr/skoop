import { expect, test } from "bun:test";
import { fillSpec, hideMagnetKeys, hideSpec, isHidden, keysIn } from "./keys";
import type { IndexerSpec } from "./settings";

const at = (url: string): Extract<IndexerSpec, { kind: "custom" }> => ({
  kind: "custom",
  url,
  format: "json",
  kinds: ["movie"],
  trackers: [],
});

test.each([
  ["https://s.example/api?apikey=k3y&q={query}", ["k3y"], "https://s.example/api?apikey=***&q={query}"],
  ["https://s.example/rss/0a1b2c3d4e5f6a7b8c/{query}", ["0a1b2c3d4e5f6a7b8c"], "https://s.example/rss/***/{query}"],
  ["https://me:pw@s.example/s?q={query}", ["me:pw"], "https://***@s.example/s?q={query}"],
  ["https://s.example/s?u=9f8e7d6c5b4a39281706&q={query}", ["9f8e7d6c5b4a39281706"], undefined],
  ["https://s.example/rss/12.0a1b2c3d4e5f6a7b.xml?q={query}", ["12.0a1b2c3d4e5f6a7b.xml"], undefined],
  [
    "https://s.example/3f2504e0-4f89-11d3-9a0c-0305e82c3301/{query}",
    ["3f2504e0-4f89-11d3-9a0c-0305e82c3301"],
    undefined,
  ],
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

test("a key is only put back where one was", () => {
  const key = "0a1b2c3d4e5f6a7b8c";
  const saved = at(`https://s.example/rss/${key}/{query}?key=a1&key=b2`);
  expect(fillSpec(hideSpec(saved), saved)).toEqual(saved);
  // Moved along the path it is still the only one there; the search word never fills in for it.
  expect(fillSpec(at("https://s.example/api/rss/***/{query}"), saved).url).toBe(
    `https://s.example/api/rss/${key}/{query}`,
  );
  expect(isHidden(fillSpec(at("https://s.example/***/***/{query}"), saved))).toBe(true);
  expect(isHidden(fillSpec(at("https://s.example/?q=***"), at("https://s.example/?q={query}")))).toBe(true);
});

test("two passkeys of one tracker each stay with their own line", () => {
  const trackers = ["0a1b2c3d4e5f6a7b8c", "9f8e7d6c5b4a392817"].map((k) => `https://t.example/${k}/announce`);
  const saved: IndexerSpec = { ...at("https://s.example/{query}"), trackers };
  expect(hideSpec(saved)).toMatchObject({
    trackers: ["https://t.example/***/announce", "https://t.example/***/announce"],
  });
  expect(fillSpec(hideSpec(saved), saved)).toEqual(saved);
});

test("a magnet keeps its hash and hides the passkeys of its sources", () => {
  const key = "0a1b2c3d4e5f6a7b8c";
  const hash = `xt=urn:btih:${"a1".repeat(20)}`;
  const tracker = encodeURIComponent(`https://t.example/${key}/announce`);
  const out = hideMagnetKeys(
    `magnet:?${hash}&tr.1=${tracker}&xs=https://s.example/x?passkey=${key}&tr=udp%3A%2F%2Fopen.example%3A1`,
  );
  expect(out).toContain(hash);
  expect(out).toContain("tr=udp%3A%2F%2Fopen.example%3A1");
  expect(out).not.toContain(key);
});

test("a Torznab key left empty is the saved one", () => {
  const saved = { kind: "torznab" as const, url: "https://s.example", api_key: "old" };
  expect(hideSpec(saved)).toEqual({ ...saved, api_key: "" });
  expect(fillSpec(hideSpec(saved), saved)).toEqual(saved);
  expect(fillSpec({ ...saved, api_key: "new" }, saved)).toMatchObject({ api_key: "new" });
});
