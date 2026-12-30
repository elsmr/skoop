import {
  configIndexerSpecs,
  detect,
  indexerFrom,
  type IndexerSpec,
  type Line,
  nameFor,
  parseLine,
  resultCheck,
  toCheck,
} from "../adapters";
import type { Config } from "../config";
import type { Db } from "../db";
import type { IndexerRow } from "../db/schema";
import { type Check, Trackers, invalid, type Indexer, type IndexerEntry } from "@skoop/contract";
import { getSetting, listIndexers, putIndexer, TRACKERS_KEY } from "../db/settings";
import {
  err,
  errAsync,
  fail,
  type Failure,
  fromSafe,
  lift,
  ok,
  okAsync,
  pool,
  type R,
  type RA,
  traverse,
} from "@skoop/std/result";

// Every indexer the daemon knows: config.toml's (read-only from the web) and
// the ones saved from the web, which can be switched off without deleting.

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

const fromConfig = (name: string) =>
  invalid(`'${name}' comes from config.toml; edit it there`, "indexer_from_config", { name });

// One the web app may change: saved from the web, not declared in config.toml.
export const webIndexer = (config: Config, db: Db, name: string): R<IndexerEntry> =>
  indexerEntries(config, db).andThen((entries) => {
    const e = entries.find((x) => x.name === name);
    return !e ? err(fail("not-found", `no indexer '${name}'`)) : e.source === "config" ? err(fromConfig(name)) : ok(e);
  });

export const saveIndexer = (
  config: Config,
  db: Db,
  p: { name: string; spec: IndexerSpec; enabled: boolean },
): R<IndexerRow> =>
  config.indexers.custom[p.name] || config.indexers.torznab[p.name]
    ? err(fromConfig(p.name))
    : putIndexer(db, p.name, p.spec, p.enabled);

// ---- from lines of text ----------------------------------------------------

// Without `indexer` the line was not saved, and `check` says why.
export type Imported = { line: string; check: Check; indexer?: IndexerEntry; spec?: IndexerSpec };
// `keep`: what to save. `already`: one that is here and stays as it is.
type Looked = { line: string; check: Check; spec?: IndexerSpec; keep?: Line & { spec: IndexerSpec }; already?: string };

const sameSite = (a: IndexerSpec, b: IndexerSpec) => a.kind === b.kind && a.url === b.url;

const look =
  (entries: IndexerEntry[], trackers: string[]) =>
  (line: string): RA<Looked> => {
    const refused = (name: string, f: Failure): RA<Looked> =>
      fromSafe(toCheck(name, errAsync(f))).map((check) => ({ line, check }));
    const parsed = parseLine(line);
    if (parsed.isErr()) return refused("indexer", parsed.error);
    const l = parsed.value;
    const called = l.name ?? new URL(l.state === "found" ? l.url : l.spec.url).hostname;
    const tested = (name: string, spec: IndexerSpec) => fromSafe(indexerFrom(name, spec, trackers).test());
    if (l.state !== "found")
      return tested(called, l.spec).map((check) =>
        l.state === "complete" || check.ok !== false ? { line, check, keep: l } : { line, check, spec: l.spec },
      );
    // The same address again, with nothing new said about it: detection must not undo a mapping made by hand.
    const same = entries.find((e) => e.spec.kind === "custom" && e.spec.url === l.url);
    if (same && l.name === undefined && l.enabled === undefined && !Object.keys(l.options).length)
      return tested(same.name, same.spec).map((check) => ({ line, check, already: same.name }));
    return detect(called, l)
      .andThen(({ spec, releases, problem }): RA<Looked> =>
        problem || !spec
          ? refused(called, problem ?? fail("indexers", "nothing found")).map((r) => ({ ...r, spec }))
          : fromSafe(resultCheck(called, l.word, okAsync(releases))).map((check) => ({
              line,
              check,
              keep: { ...l, state: "known", spec },
            })),
      )
      .orElse((f) => refused(called, f));
  };

const keep = (config: Config, db: Db, { line, check, spec, keep: l, already }: Looked): R<Imported> =>
  indexerEntries(config, db).andThen((entries): R<Imported> => {
    const done = (indexer: IndexerEntry): Imported => ({ line, check: { ...check, name: indexer.name }, indexer });
    const kept = entries.find((e) => e.name === already);
    if (kept) return ok(done(kept));
    if (!l) return ok({ line, check, spec });
    // Only the same site is replaced: a name in a list from someone else may be one of yours by chance.
    const target = entries.find((e) => sameSite(e.spec, l.spec) && (l.name === undefined || e.name === l.name));
    if (target?.source === "config") return ok(done(target));
    const name = target?.name ?? nameFor(l, new Set(entries.map((e) => e.name)));
    const enabled = l.enabled ?? (l.state === "complete" || !target || target.enabled);
    return saveIndexer(config, db, { name, spec: l.spec, enabled }).map((row) =>
      done({ name, source: "web", enabled: row.enabled, spec: row.spec }),
    );
  });

// Each line asked at the same time, then saved in order, so names given here do not depend on
// which site is quickest.
export const importIndexers = (config: Config, db: Db, lines: string[]): RA<Imported[]> =>
  lift(indexerEntries(config, db))
    .andThen((entries) =>
      lift(defaultTrackers(config, db)).andThen((trackers) => pool(lines, 8, look(entries, trackers))),
    )
    .andThen((looked) => traverse(looked, (x) => lift(keep(config, db, x))));
