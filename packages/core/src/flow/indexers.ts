import {
  configIndexerSpecs,
  detect,
  guess,
  indexerFrom,
  type IndexerSpec,
  type Line,
  named,
  nameFor,
  parseLine,
  resultCheck,
  toCheck,
} from "../adapters";
import type { Config } from "../config";
import type { Db } from "../db";
import type { IndexerRow } from "../db/schema";
import { type Check, Trackers, invalid, type Indexer, type IndexerEntry, type Release } from "@skoop/contract";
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

// Many sites give only a hash, and DHT alone finds few peers for it, on a new install often none.
// From https://github.com/ngosang/trackerslist, trackers_best.
export const PUBLIC_TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://explodie.org:6969/announce",
  "udp://open.tracker.cl:1337/announce",
  "udp://tracker.qu.ax:6969/announce",
  "udp://tracker.theoks.net:6969/announce",
  "udp://tracker.dler.org:6969/announce",
];

// Like indexers, config.toml is the operator's word: a non-empty
// [indexers].trackers locks the list and the web app only reads it.
// An empty list saved in the web app means none.
export const defaultTrackers = (config: Config, db: Db): R<string[]> =>
  config.indexers.trackers.length
    ? ok(config.indexers.trackers)
    : getSetting(db, TRACKERS_KEY, Trackers).map((saved) => saved ?? PUBLIC_TRACKERS);

// A magnet that names no tracker was made from a hash while there were none to add.
export const withTrackers = (release: Release, trackers: string[]): Release =>
  release.magnet && !/[?&]tr(\.\d+)?=/.test(release.magnet)
    ? { ...release, magnet: [release.magnet, ...trackers.map((t) => `tr=${encodeURIComponent(t)}`)].join("&") }
    : release;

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
export type Imported = { check: Check; indexer?: IndexerEntry; spec?: IndexerSpec };
// `keep`: what to save, over the entry named `over` if it is one that is here.
type Looked = {
  check: Check;
  spec?: IndexerSpec;
  keep?: { name?: string; enabled?: boolean; spec: IndexerSpec };
  over?: string;
};

// A Torznab address works with and without its last slash.
const plain = (spec: IndexerSpec): IndexerSpec =>
  spec.kind === "torznab" ? { ...spec, url: spec.url.replace(/\/$/, "") } : spec;
const same = (a: IndexerSpec, b: IndexerSpec) => Bun.deepEquals(plain(a), plain(b));

// The one a line is about, if it is here already. One that says everything may come from someone else's
// list, so there the name and the API key have to be the same too.
const about = (l: Line, entries: IndexerEntry[]) =>
  entries.find(({ name, spec }) => {
    if (l.name !== undefined && named(name) !== l.name) return false;
    if (l.state === "found") return spec.kind === "custom" && spec.url === l.url;
    if (l.state === "unsearched") return spec.kind === "custom" && l.urls.includes(spec.url);
    const [a, b] = [plain(spec), plain(l.spec)];
    if (a.url !== b.url || a.kind !== b.kind) return false;
    return l.state === "known" || a.kind !== "torznab" || b.kind !== "torznab" || a.api_key === b.api_key;
  });

const look =
  (entries: IndexerEntry[], trackers: string[]) =>
  (line: string): RA<Looked> => {
    const refused = (name: string, f: Failure): RA<Looked> =>
      fromSafe(toCheck(name, errAsync(f))).map((check) => ({ check }));
    const parsed = parseLine(line);
    if (parsed.isErr()) return refused("indexer", parsed.error);
    const l = parsed.value;
    const here = about(l, entries);
    const called = here?.name ?? l.name ?? new URL("spec" in l ? l.spec.url : line.trim()).hostname;
    const { name, enabled } = l;
    // What works is kept; what does not only when that loses nothing.
    const tested = (spec: IndexerSpec, complete: boolean) =>
      fromSafe(indexerFrom(called, spec, trackers).test()).map((check): Looked =>
        check.ok !== false || (here ? same(here.spec, spec) : complete)
          ? { check, keep: { name, enabled, spec }, over: here?.name }
          : { check, spec },
      );
    if ("spec" in l) return tested(l.spec, l.state === "complete");
    // Detection must not undo a mapping made by hand, so a known address only changes in what the line says.
    if (here?.spec.kind === "custom") return tested({ ...here.spec, ...l.options }, false);
    return (l.state === "found" ? detect(called, l) : guess(called, l))
      .andThen(({ spec, releases, problem }): RA<Looked> =>
        problem || !spec
          ? refused(called, problem ?? fail("indexers", "nothing found")).map((r) => ({ ...r, spec }))
          : fromSafe(resultCheck(called, l.word, okAsync(releases))).map((check) => ({
              check,
              keep: { name, enabled, spec },
            })),
      )
      .orElse((f) => refused(called, f));
  };

const keep = (config: Config, db: Db, { check, spec, keep: k, over }: Looked): R<Imported> =>
  indexerEntries(config, db).andThen((entries): R<Imported> => {
    if (!k) return ok({ check, spec });
    const done = (indexer: IndexerEntry): Imported => ({ check: { ...check, name: indexer.name }, indexer });
    // `over` was looked up before the asking; the same line twice in one paste is only seen here.
    const target =
      entries.find((e) => e.name === over) ??
      entries.find((e) => same(e.spec, k.spec) && (k.name === undefined || named(e.name) === k.name));
    if (target?.source === "config") return ok(done(target));
    const name = target?.name ?? nameFor(k, new Set(entries.map((e) => e.name)));
    const enabled = k.enabled ?? target?.enabled ?? true;
    return saveIndexer(config, db, { name, spec: k.spec, enabled }).map((row) =>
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
