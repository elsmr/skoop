import { constants } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { type Config, LIBRARY_DEFAULTS } from "../config";
import type { Db } from "../db";
import { LibraryOverlay, invalid, type LibraryView } from "@skoop/contract";
import { folderOf } from "../plan/disk";
import { overlapping } from "../plan/library";
import { getSetting, LIBRARY_KEY, putSetting } from "../db/settings";
import { attemptAsync, errAsync, lift, type R, type RA, ResultAsync, traverse } from "@skoop/std/result";

// Where a library root comes from, in order of precedence. config.toml and
// env are the operator's word; the web app only gets a say while the file
// still holds what `init --yes` wrote ("default").

const KEYS = ["movies", "series"] as const;
const envVar = (key: (typeof KEYS)[number]) => `SKOOP_LIBRARY__${key.toUpperCase()}`;

export const libraryView = (config: Config, db: Db, env: NodeJS.ProcessEnv = process.env): R<LibraryView> =>
  getSetting(db, LIBRARY_KEY, LibraryOverlay).map((saved) => {
    const one = (key: (typeof KEYS)[number]): LibraryView["movies"] => {
      const fromConfig = config.library[key];
      if (env[envVar(key)] !== undefined) return { paths: fromConfig, source: "env" };
      if (fromConfig.join("\0") !== LIBRARY_DEFAULTS[key].join("\0")) return { paths: fromConfig, source: "config" };
      const web = saved?.[key];
      return web ? { paths: web, source: "web" } : { paths: fromConfig, source: "default" };
    };
    return { movies: one("movies"), series: one("series") };
  });

// Read on every use (a cheap point query), so a change in the web app
// applies to the next import, scan or check without a restart.
export const effectiveLibrary = (config: Config, db: Db): R<Config["library"]> =>
  libraryView(config, db).map((view) => ({ movies: view.movies.paths, series: view.series.paths }));

// The view with what each root's disk says now.
export const withFolders = (view: LibraryView): RA<LibraryView> =>
  ResultAsync.combine(KEYS.map((k) => ResultAsync.combine(view[k].paths.map(folderOf)))).map(
    ([movies = [], series = []]) => ({
      movies: { ...view.movies, folders: movies },
      series: { ...view.series, folders: series },
    }),
  );

// Created if missing (a bind mount is usually empty at first), then the
// same writability test doctor runs.
export const usableDir = (dir: string): RA<void> =>
  attemptAsync(
    "library",
    mkdir(dir, { recursive: true }).then(() => access(dir, constants.W_OK)),
  ).mapErr(() => invalid(`${dir}: cannot create or not writable by the daemon`, "root_not_writable", { dir }));

// Locked roots say where to edit instead.
export const saveLibrary = (
  config: Config,
  db: Db,
  p: Partial<Config["library"]>,
  env: NodeJS.ProcessEnv = process.env,
): RA<LibraryView> =>
  lift(libraryView(config, db, env)).andThen((view) => {
    const keys = KEYS.filter((k) => p[k] !== undefined);
    const locked = keys.find((k) => view[k].source === "env" || view[k].source === "config");
    if (locked)
      return errAsync(
        invalid(`${locked} is set in ${view[locked].source === "env" ? envVar(locked) : "the config file"}`),
      );
    const next = { movies: p.movies ?? view.movies.paths, series: p.series ?? view.series.paths };
    const nested = overlapping([...next.movies, ...next.series]);
    if (nested)
      return errAsync(
        invalid(
          `${nested[0]} and ${nested[1]}: each library folder needs its own, not one inside another`,
          "roots_nested",
        ),
      );
    return traverse(
      keys.flatMap((k) => next[k]),
      usableDir,
    ).andThen(() =>
      lift(
        getSetting(db, LIBRARY_KEY, LibraryOverlay)
          .andThen((saved) =>
            putSetting(db, LIBRARY_KEY, { ...saved, ...Object.fromEntries(keys.map((k) => [k, next[k]])) }),
          )
          .andThen(() => libraryView(config, db, env)),
      ),
    );
  });
