import { expect, test } from "bun:test";
import type { LibraryView } from "@skoop/contract";
import { libraryOf, stepsFor, untouched } from "./onboarding";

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

const pick = (path: string, kind: "movies" | "series" = "movies") => ({ path, kind, copies: false });
const windows = {
  movies: String.raw`C:\Users\me\Videos\Skoop\Movies`,
  series: String.raw`C:\Users\me\Videos\Skoop\Series`,
};

test("what was not picked goes to the new folder, or beside a picked folder that holds it", () => {
  expect(libraryOf(windows, [])).toEqual({ movies: [windows.movies], series: [windows.series] });
  const videos = String.raw`c:\Users\me\Videos`;
  expect(libraryOf(windows, [pick(videos)])).toEqual({
    movies: [videos],
    series: [String.raw`c:\Users\me\Skoop\Series`],
  });
  const linux = { movies: "/home/me/Videos/Skoop/Movies", series: "/home/me/Videos/Skoop/Series" };
  expect(libraryOf(linux, [pick("/home/me/Videos", "series")]).movies).toEqual(["/home/me/Skoop/Movies"]);
});

test("a picked folder that only starts the same, or lies elsewhere, moves nothing", () => {
  for (const path of [String.raw`C:\Users\me\Vid`, String.raw`C:\Users\me\Videos\Films`, String.raw`D:\Films`])
    expect(libraryOf(windows, [pick(path)]).series).toEqual([windows.series]);
  expect(libraryOf(windows, [pick(String.raw`C:\Users\me\Videos`), pick(String.raw`D:\TV`, "series")]).series).toEqual([
    String.raw`D:\TV`,
  ]);
});

test("the new folder is never inside any picked one, and there is none where nothing can lie beside", () => {
  const seriesWith = (...paths: string[]) =>
    libraryOf(
      windows,
      paths.map((p) => pick(p)),
    ).series;
  expect(seriesWith(String.raw`C:\Users\me\Videos\Skoop`)).toEqual([String.raw`C:\Users\me\Videos\Series`]);
  expect(seriesWith(String.raw`C:\Users\me\Videos`, String.raw`C:\Users\me\Skoop`)).toEqual([
    String.raw`C:\Users\me\Series`,
  ]);
  expect(seriesWith("C:\\")).toEqual([]);
  const share = { movies: String.raw`\\nas\media\Skoop\Movies`, series: String.raw`\\nas\media\Skoop\Series` };
  expect(libraryOf(share, [pick(String.raw`\\nas\media`)]).series).toEqual([]);
});
