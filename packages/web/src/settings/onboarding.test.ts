import { expect, test } from "bun:test";
import type { LibraryView } from "@skoop/contract";
import { stepsFor, untouched } from "./onboarding";

const from = (movies: LibraryView["movies"]["source"], series = movies): LibraryView => ({
  movies: { paths: ["/m"], source: movies },
  series: { paths: ["/s"], source: series },
});

test("the folders are asked for unless both are set outside the app", () => {
  expect(stepsFor(from("default"))[0]).toBe("folders");
  expect(stepsFor(from("env", "web"))[0]).toBe("folders");
  expect(stepsFor(from("env", "config"))[0]).toBe("indexers");
});

test("only a server with no indexer and no folders from the app is untouched", () => {
  expect(untouched(from("default"), 0)).toBe(true);
  expect(untouched(from("env"), 0)).toBe(true);
  expect(untouched(from("default"), 1)).toBe(false);
  expect(untouched(from("default", "web"), 0)).toBe(false);
});
