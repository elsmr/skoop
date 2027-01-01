import { expect, test } from "bun:test";
import { saveOptions } from "./Library";

const at = (path: string, free?: number) => ({ path, usable: true, free });
const labels = (...args: Parameters<typeof saveOptions>) => saveOptions(...args).map((o) => o.label);

test("a folder goes by its own name, or by its path when two have the same name", () => {
  expect(labels([at("/media/Movies", 212e9), at("/more/movies/Arjan extra")], undefined)).toEqual([
    "Movies (212 GB free)",
    "Arjan extra",
  ]);
  expect(labels([at("/a/Movies"), at("/b/movies/")], undefined)).toEqual(["/a/Movies", "/b/movies/"]);
});

test("a chosen folder that is gone is still shown, as not available", () => {
  expect(saveOptions([at("/media/Movies")], "/more/movies/Arjan extra").at(-1)).toEqual({
    value: "/more/movies/Arjan extra",
    label: "Arjan extra (not available now)",
  });
});
