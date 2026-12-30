import { expect, test } from "bun:test";
import { draftFrom } from "./IndexerEditor";
import { withKey } from "./Indexers";

test("a key goes into the address, before what is said after the #", () => {
  const jackett = "http://127.0.0.1:9117/api/v2.0/indexers/fake/results/torznab/";
  expect(withKey(jackett, "k&y")).toBe(`${jackett}?apikey=k%26y`);
  expect(withKey("https://site.example/torznab/api?t=search#name=site", "k")).toBe(
    "https://site.example/torznab/api?t=search&apikey=k#name=site",
  );
});

test("a link from Jackett or Prowlarr is set up by hand as Torznab, with its key in the field for it", () => {
  expect(draftFrom("http://127.0.0.1:9696/1/api?apikey=k")).toMatchObject({
    kind: "torznab",
    url: "http://127.0.0.1:9696/1",
    apiKey: "k",
  });
  expect(draftFrom("http://127.0.0.1:9117/api/v2.0/indexers/fake/results/torznab/")).toMatchObject({
    kind: "torznab",
    url: "http://127.0.0.1:9117/api/v2.0/indexers/fake/results/torznab",
    apiKey: "",
  });
  expect(draftFrom("https://site.example/1/api?q=harbor")).toMatchObject({ kind: "custom" });
});
