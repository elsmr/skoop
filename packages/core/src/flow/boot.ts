import { basename, dirname } from "node:path";
import { type Adapters, buildAdapters, type Engine, type Images } from "../adapters";
import type { Config } from "../config";
import { type Db, listDownloads } from "../db";
import { placeDownloads } from "../db/settings";
import { log } from "../log";
import { PER_DRIVE } from "../plan/disk";
import { knowDrive } from "../plan/library";
import { type Pipeline, pipeline } from "./pipeline";

export type App = { adapters: Adapters; pipeline: Pipeline };

// The adapters for what `config` holds now. A save makes every section a new
// object (flow/settings.ts), so one that is still the same means nothing changed.
// The GPU is looked for once per process, so its adapter stays.
const adaptersOf = (config: Config, engine?: Engine): Adapters => {
  const first = buildAdapters(config, engine);
  const state = { from: config.metadata, built: first };
  const now = () => {
    if (state.from !== config.metadata) {
      state.from = config.metadata;
      state.built = buildAdapters(config, engine, undefined, first.hwaccel);
    }
    return state.built;
  };
  return {
    hwaccel: first.hwaccel,
    get metadata() {
      return now().metadata;
    },
    get indexers() {
      return now().indexers;
    },
    get downloaders() {
      return now().downloaders;
    },
    get players() {
      return now().players;
    },
    get enrichers() {
      return now().enrichers;
    },
  };
};

// The one place config, db and adapters are wired together; every entry point
// (cli command, daemon, a future web layer) starts here.
export const boot = (config: Config, db: Db, engine?: Engine, images?: Images): App => {
  const adapters = adaptersOf(config, engine);
  if (engine) placeDownloads(db, config.clients.builtin.download_dir).mapErr(log.failure);
  // A drive that is unplugged when Skoop starts is missed too.
  for (const { downloadDir } of listDownloads(db).unwrapOr([]))
    if (downloadDir && basename(downloadDir) === PER_DRIVE) knowDrive(dirname(downloadDir));
  return { adapters, pipeline: pipeline(config, adapters, db, images) };
};
