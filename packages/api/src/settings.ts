import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fillSpec, hideSpec, invalid, IndexerSave, isHidden } from "@skoop/contract";
import {
  clearClients,
  saveClients,
  saveIndexer as saveIndexerOf,
  saveLibrary,
  saveQuality,
  webIndexer as webIndexerOf,
  checkService,
  type Config,
  oidcProvider,
  collectChecks,
  defaultTrackers,
  clientsView,
  libraryView,
  playbackView,
  savePlayback,
  deleteIndexer,
  deleteSetting,
  indexerEntries,
  indexerFrom,
  indexerLine,
  importIndexers,
  paths,
  putSetting,
  setIndexerEnabled,
  TRACKERS_KEY,
  qualityView,
} from "@skoop/core";
import * as v from "valibot";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { missing } from "./http";
import type { Handlers } from "./ops";
import { attemptAsync, fromSafe, errAsync, lift, okAsync, type RA } from "@skoop/std/result";

export const settingsHandlers = (
  ctx: Ctx,
  webVersion: string,
): Pick<
  Handlers,
  | "listIndexers"
  | "saveIndexer"
  | "exportIndexers"
  | "importIndexers"
  | "testIndexer"
  | "updateIndexer"
  | "deleteIndexer"
  | "getSettings"
  | "setSettings"
  | "getTrackers"
  | "setTrackers"
  | "getClients"
  | "setClients"
  | "clearClients"
  | "getQuality"
  | "setQuality"
  | "getPlayback"
  | "setPlayback"
  | "getLibraryRoots"
  | "setLibraryRoots"
  | "listDirs"
  | "health"
> => {
  const { db, config, settings, health, version } = ctx;
  // Last live test per indexer in this process; a save or a Test refreshes it.
  const checks = new Map<string, T.IndexerView["check"]>();
  const testIndexer = (name: string, spec: T.IndexerSpec): RA<T.Check> =>
    lift(defaultTrackers(config, db)).andThen((trackers) =>
      attemptAsync("api", indexerFrom(name, spec, trackers).test()).andTee((check) => {
        // Not for a form being tried, nor for a slow test of what has been changed since.
        const saved = indexerEntries(config, db).unwrapOr([]);
        if (saved.some((e) => e.name === name && Bun.deepEquals(e.spec, spec))) checks.set(name, check);
      }),
    );
  const viewOf = (e: T.IndexerEntry): T.IndexerView => ({
    ...e,
    spec: hideSpec(e.spec),
    check: checks.get(e.name),
  });
  // Settings as they come from a client, which never had the keys saved for this name.
  const withKeys = (name: string, sent: T.IndexerSpec): RA<T.IndexerSpec> =>
    lift(indexerEntries(config, db)).andThen((entries) => {
      const saved = entries.find((e) => e.name === name);
      const spec = saved ? fillSpec(sent, saved.spec) : sent;
      return isHidden(spec)
        ? errAsync(invalid("the address has *** where its key goes: type the key there", "indexer_key_missing"))
        : okAsync(spec);
    });
  const indexerViews = (): RA<T.IndexerView[]> =>
    lift(indexerEntries(config, db)).map((entries) => entries.map(viewOf));
  const webIndexer = (name: string) => lift(webIndexerOf(config, db, name));
  const saveIndexer = (p: v.InferOutput<typeof IndexerSave>): RA<T.IndexerView> =>
    withKeys(p.name, p.spec).andThen((spec) =>
      lift(saveIndexerOf(config, db, { ...p, spec })).andThen((row) =>
        testIndexer(p.name, spec).map(() =>
          viewOf({ name: row.name, source: "web", enabled: row.enabled, spec: row.spec }),
        ),
      ),
    );
  const healthReport = (remote: boolean, only: string | undefined): RA<T.HealthReport> =>
    (only === undefined ? collectChecks({ config, db, daemonUp: true, remote }) : checkService(config, only)).map(
      (all) => ({
        instance: {
          version,
          webVersion,
          pid: process.pid,
          startedAt: health().startedAt,
          listen: config.daemon.listen,
          configFile: paths.configFile,
          dbFile: paths.db,
        },
        checks: all,
        at: Temporal.Now.instant().toString(),
      }),
    );
  const providerAnswers =
    (patch: T.SettingsPatch) =>
    ({ auth }: Config): RA<unknown> =>
      auth.oidc && ["auth.oidc.issuer", "auth.oidc.allow_http"].some((key) => key in patch)
        ? oidcProvider(auth.oidc).test()
        : okAsync(undefined);
  const trackersView = (): RA<T.TrackersView> =>
    lift(defaultTrackers(config, db)).map((trackers) => ({
      trackers,
      source: config.indexers.trackers.length ? "config" : "web",
    }));
  // "/media/Mo" lists /media/* starting with "Mo"; "/media/" lists all of it.
  // Directories only, dotfolders only when asked for; an unreadable parent is
  // an empty list, not an error.
  const dirs = (typed: string): Promise<T.DirsView> => {
    const path = resolve(typed);
    const [parent, prefix] = typed.endsWith("/") || typed.endsWith(sep) ? [path, ""] : [dirname(path), basename(path)];
    const shown = (name: string) =>
      name.toLowerCase().startsWith(prefix.toLowerCase()) && (prefix.startsWith(".") || !name.startsWith("."));
    return attemptAsync("api", stat(path))
      .match(
        (s) => s.isDirectory(),
        () => false,
      )
      .then((exists) =>
        attemptAsync("api", readdir(parent, { withFileTypes: true }))
          .unwrapOr([])
          .then((entries) => ({
            exists,
            dirs: entries
              .filter((e) => e.isDirectory() && shown(e.name))
              .map((e) => join(parent, e.name))
              .toSorted()
              .slice(0, 50),
          })),
      );
  };
  return {
    listIndexers: () => indexerViews(),
    saveIndexer: ({ body }) => saveIndexer(body),
    exportIndexers: () => lift(indexerEntries(config, db)).map((entries) => ({ lines: entries.map(indexerLine) })),
    importIndexers: ({ body }) =>
      importIndexers(config, db, body.lines).map((all) =>
        all.map(({ indexer, check, spec }) => {
          if (!indexer) return { check, spec: spec && hideSpec(spec) };
          checks.set(indexer.name, check);
          return { check, indexer: viewOf(indexer) };
        }),
      ),
    // A form being filled in (spec given) or a saved one by name.
    testIndexer: ({ body: p }) =>
      p.spec
        ? withKeys(p.name, p.spec).andThen((spec) => testIndexer(p.name, spec))
        : lift(indexerEntries(config, db)).andThen((entries) => {
            const e = entries.find((x) => x.name === p.name);
            return e ? testIndexer(e.name, e.spec) : errAsync(missing(`no indexer '${p.name}'`));
          }),
    updateIndexer: ({ params, body: p }) =>
      webIndexer(params.name).andThen((e) =>
        p.spec
          ? saveIndexer({ name: e.name, spec: p.spec, enabled: p.enabled ?? e.enabled })
          : lift(setIndexerEnabled(db, e.name, p.enabled ?? e.enabled)).map((row) =>
              viewOf({ ...e, enabled: row?.enabled ?? e.enabled }),
            ),
      ),
    deleteIndexer: ({ params }) =>
      webIndexer(params.name)
        .andThen((e) => lift(deleteIndexer(db, e.name)))
        .map((deleted) => ({ deleted })),
    getSettings: () => okAsync(settings.view()),
    // The status page and the players and languages it lists follow a save.
    setSettings: ({ body, query }) =>
      settings.save(body, query.unchecked ? undefined : providerAnswers(body)).andTee(() => ctx.publish()),
    // `source` says where the list in force comes from; a list in config.toml is read-only here.
    getTrackers: () => trackersView(),
    setTrackers: ({ body: p }) =>
      (config.indexers.trackers.length
        ? errAsync(invalid("trackers come from config.toml; edit them there", "trackers_from_config"))
        : lift(p.trackers.length ? putSetting(db, TRACKERS_KEY, p.trackers) : deleteSetting(db, TRACKERS_KEY))
      ).andThen(trackersView),
    // The external torrent client; none saved means builtin takes everything.
    getClients: () => lift(clientsView(config, db)),
    setClients: ({ body }) => saveClients(config, db, body),
    clearClients: () => clearClients(config, db),
    getQuality: () => lift(qualityView(config, db)),
    setQuality: ({ body }) => lift(saveQuality(config, db, body)),
    // Read by anyone: Play now shows only while it is on.
    getPlayback: () => lift(playbackView(config, db)),
    setPlayback: ({ body }) => lift(savePlayback(config, db, body)),
    getLibraryRoots: () => lift(libraryView(config, db)),
    // resolve() drops `..` and a trailing slash, so a root is stored one way.
    setLibraryRoots: ({ body: o }) =>
      saveLibrary(config, db, {
        ...(o.movies !== undefined && { movies: o.movies.map((p) => resolve(p)) }),
        ...(o.series !== undefined && { series: o.series.map((p) => resolve(p)) }),
      }),
    // Browsing the host's folders is the owner's business, like setting them.
    listDirs: ({ query }) => fromSafe(dirs(query.path)),
    // Local checks only unless ?remote: those call every configured service.
    health: ({ query }) => healthReport(query.remote === true, query.only),
  };
};
