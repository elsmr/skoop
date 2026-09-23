import { type Config, LIBRARY_DEFAULTS } from "../config";
import type { Db } from "../db";
import { getSetting, LIBRARY_KEY, LibraryOverlay } from "../db/settings";
import type { R } from "../result";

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
