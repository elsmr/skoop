import { expect, test } from "bun:test";
import { applyEnv, LIBRARY_DEFAULTS, parseConfig } from "../config";
import { openDb } from "../db";
import { LIBRARY_KEY, putSetting } from "../db/settings";
import { unwrap } from "../test";
import { effectiveLibrary, libraryView, saveLibrary } from "./library";

const fresh = () => openDb(":memory:")._unsafeUnwrap();
const cfg = (library: Record<string, string | string[]>, env: NodeJS.ProcessEnv = {}) =>
  unwrap(parseConfig(applyEnv({ library }, env)));

test("library: the web overlay applies only while config.toml holds the defaults", () => {
  const db = fresh();
  putSetting(db, LIBRARY_KEY, { movies: ["/web/Movies"] })._unsafeUnwrap();
  expect(libraryView(cfg(LIBRARY_DEFAULTS), db, {})._unsafeUnwrap()).toEqual({
    movies: { paths: ["/web/Movies"], source: "web" },
    series: { paths: LIBRARY_DEFAULTS.series, source: "default" },
  });
  expect(
    effectiveLibrary(cfg({ movies: "/toml/Movies", series: LIBRARY_DEFAULTS.series }), db)._unsafeUnwrap(),
  ).toEqual({
    movies: ["/toml/Movies"],
    series: LIBRARY_DEFAULTS.series,
  });
});

test("library: env wins even when it names the default path", () => {
  const db = fresh();
  putSetting(db, LIBRARY_KEY, { movies: ["/web/Movies"], series: ["/web/Shows"] })._unsafeUnwrap();
  const env = { SKOOP_LIBRARY__MOVIES: "/media/Movies" };
  expect(libraryView(cfg(LIBRARY_DEFAULTS, env), db, env)._unsafeUnwrap()).toEqual({
    movies: { paths: LIBRARY_DEFAULTS.movies, source: "env" },
    series: { paths: ["/web/Shows"], source: "web" },
  });
});

test("library: a root from config.toml or env is refused, nested roots too", async () => {
  const db = fresh();
  expect(await saveLibrary(cfg({ ...LIBRARY_DEFAULTS, movies: "/toml/Movies" }), db, { movies: ["/web"] }, {})).toBeErr(
    expect.objectContaining({ scope: "invalid", message: "movies comes from config.toml; edit it there" }),
  );
  const env = { SKOOP_LIBRARY__SERIES: "/env/Series" };
  expect(await saveLibrary(cfg(LIBRARY_DEFAULTS, env), db, { series: ["/web"] }, env)).toBeErr(
    expect.objectContaining({ scope: "invalid", message: "series comes from SKOOP_LIBRARY__SERIES; edit it there" }),
  );
  expect(await saveLibrary(cfg(LIBRARY_DEFAULTS), db, { movies: ["/lib"], series: ["/lib/Series"] }, {})).toBeErr(
    expect.objectContaining({ code: "roots_nested" }),
  );
});

test("library: a list of roots per kind, from config.toml, env as JSON, or the web app", async () => {
  const db = fresh();
  expect(
    effectiveLibrary(cfg({ movies: ["/a/Movies", "/b/Movies"], series: "/a/Series" }), db)._unsafeUnwrap(),
  ).toEqual({
    movies: ["/a/Movies", "/b/Movies"],
    series: ["/a/Series"],
  });
  const env = { SKOOP_LIBRARY__SERIES: '["/a/Series","/b/Series"]' };
  expect(libraryView(cfg(LIBRARY_DEFAULTS, env), db, env)._unsafeUnwrap().series.paths).toEqual([
    "/a/Series",
    "/b/Series",
  ]);
  expect(await saveLibrary(cfg(LIBRARY_DEFAULTS), db, { movies: ["/x/Movies", "/x/Movies/More"] }, {})).toBeErr(
    expect.objectContaining({ code: "roots_nested" }),
  );
});
