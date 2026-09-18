import { configIndexerSpecs, indexerFrom, type IndexerSpec } from "../adapters";
import type { Config } from "../config";
import type { Db } from "../db";
import { getSetting, listIndexers, TRACKERS_KEY, Trackers } from "../db/settings";
import { ok, type R } from "../result";
import type { Indexer } from "../types";

// Every indexer the daemon knows: config.toml's (read-only from the web) and
// the ones saved from the web, which can be switched off without deleting.
export type IndexerEntry = { name: string; source: "config" | "web"; enabled: boolean; spec: IndexerSpec };

export const indexerEntries = (config: Config, db: Db): R<IndexerEntry[]> =>
  listIndexers(db).map((rows) => [
    ...configIndexerSpecs(config).map((x) => ({ ...x, source: "config" as const, enabled: true })),
    ...rows
      .filter((r) => !config.indexers.custom[r.name] && !config.indexers.torznab[r.name])
      .map((r) => ({ name: r.name, source: "web" as const, enabled: r.enabled, spec: r.spec })),
  ]);

// Like indexers, config.toml is the operator's word: a non-empty
// [indexers].trackers locks the list and the web app only reads it.
export const defaultTrackers = (config: Config, db: Db): R<string[]> =>
  config.indexers.trackers.length
    ? ok(config.indexers.trackers)
    : getSetting(db, TRACKERS_KEY, Trackers).map((saved) => saved ?? []);

// Read on every search, so a change in the web app applies to the next one.
export const activeIndexers = (config: Config, db: Db): R<Indexer[]> =>
  indexerEntries(config, db).andThen((entries) =>
    defaultTrackers(config, db).map((trackers) =>
      entries.filter((e) => e.enabled).map((e) => indexerFrom(e.name, e.spec, trackers)),
    ),
  );
