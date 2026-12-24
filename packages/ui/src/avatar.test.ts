import { expect, test } from "bun:test";
import { initials } from "./avatar";

test.each([
  ["Ada Lovelace", "AL"],
  ["dev", "D"],
  ["  mary  ann  smith ", "MS"],
  ["", ""],
])("initials of %p are %p", (name, want) => {
  expect(initials(name)).toBe(want);
});
