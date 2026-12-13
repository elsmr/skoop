import { expect, test } from "bun:test";
import * as v from "valibot";
import { AbsolutePath } from "./settings";

test("an absolute path is POSIX or Windows, never relative", () => {
  const ok = (s: string) => v.safeParse(AbsolutePath, s).success;
  const absolute = ["/media", " /media/Movies ", "C:\\Media", "c:/Media", "\\\\nas\\media"];
  expect(absolute.filter(ok)).toEqual(absolute);
  expect(["media/x", "./media", "C:media", "", "\\media"].filter(ok)).toEqual([]);
});
