import { type Adapters, buildAdapters, type Engine, type Images } from "../adapters";
import type { Config } from "../config";
import type { Db } from "../db";
import { type Pipeline, pipeline } from "./pipeline";

export type App = { adapters: Adapters; pipeline: Pipeline };

// The one place config, db and adapters are wired together; every entry point
// (cli command, daemon, a future web layer) starts here.
export const boot = (config: Config, db: Db, engine?: Engine, images?: Images): App => {
  const adapters = buildAdapters(config, engine);
  return { adapters, pipeline: pipeline(config, adapters, db, images) };
};
