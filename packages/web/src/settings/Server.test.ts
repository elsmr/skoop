import { expect, test } from "bun:test";
import { hasOthers } from "./Server";

const a = { name: "a", url: "http://a.example" };
const b = { name: "b", url: "http://b.example" };

test("another server is a known one, or this computer while it is on, that is not showing", () => {
  expect(hasOthers({ builtin: false, servers: [a, b], current: a.url })).toBe(true);
  expect(hasOthers({ builtin: true, servers: [a], current: a.url })).toBe(true);
  expect(hasOthers({ builtin: true, servers: [a], current: "this-computer" })).toBe(true);
  expect(hasOthers({ builtin: false, servers: [a], current: a.url })).toBe(false);
  expect(hasOthers({ builtin: true, servers: [], current: "this-computer" })).toBe(false);
});
