import { constants } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { type Config, LIBRARY_DEFAULTS } from "../config";
import type { Db } from "../db";
import { getSetting, LIBRARY_KEY, LibraryOverlay, putSetting } from "../db/settings";
import { attemptAsync, errAsync, invalid, lift, type R, type RA, traverse } from "../result";

// Where a library root comes from, in order of precedence. config.toml and
// env are the operator's word; the web app only gets a say while the file
// still holds what `init --yes` wrote ("default").
export type LibrarySource = "env" | "config" | "web" | "default";
export type LibraryView = Record<"movies" | "series", { path: string; source: LibrarySource }>;

const KEYS = ["movies", "series"] as const;
const envVar = (key: (typeof KEYS)[number]) => `SKOOP_LIBRARY__${key.toUpperCase()}`;

export const libraryView = (config: Config, db: Db, env: NodeJS.ProcessEnv = process.env): R<LibraryView> =>
  getSetting(db, LIBRARY_KEY, LibraryOverlay).map((saved) => {
    const one = (key: (typeof KEYS)[number]): LibraryView["movies"] => {
      const fromConfig = config.library[key];
      if (env[envVar(key)] !== undefined) return { path: fromConfig, source: "env" };
      if (fromConfig !== LIBRARY_DEFAULTS[key]) return { path: fromConfig, source: "config" };
      const web = saved?.[key];
      return web ? { path: web, source: "web" } : { path: fromConfig, source: "default" };
    };
    return { movies: one("movies"), series: one("series") };
  });

// Read on every use (a cheap point query), so a change in the web app
// applies to the next import, scan or check without a restart.
export const effectiveLibrary = (config: Config, db: Db): R<Config["library"]> =>
  libraryView(config, db).map((view) => ({ movies: view.movies.path, series: view.series.path }));

// Created if missing (a bind mount is usually empty at first), then the
// same writability test doctor runs. Locked roots say where to edit instead.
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
        invalid(
          `${locked} comes from ${view[locked].source === "env" ? envVar(locked) : "config.toml"}; edit it there`,
        ),
      );
    const next = { movies: p.movies ?? view.movies.path, series: p.series ?? view.series.path };
    const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
    if (inside(next.movies, next.series) || inside(next.series, next.movies))
      return errAsync(invalid("movies and series need separate folders, not one inside the other", "roots_nested"));
    const usable = (dir: string) =>
      attemptAsync(
        "library",
        mkdir(dir, { recursive: true }).then(() => access(dir, constants.W_OK)),
      ).mapErr(() => invalid(`${dir}: cannot create or not writable by the daemon`, "root_not_writable", { dir }));
    return traverse(keys, (k) => usable(next[k])).andThen(() =>
      lift(
        getSetting(db, LIBRARY_KEY, LibraryOverlay)
          .andThen((saved) =>
            putSetting(db, LIBRARY_KEY, { ...saved, ...Object.fromEntries(keys.map((k) => [k, next[k]])) }),
          )
          .andThen(() => libraryView(config, db, env)),
      ),
    );
  });
