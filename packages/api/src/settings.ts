import type { BunRequest } from "bun";
import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  invalid,
  QualityOverlay,
  IndexerSave,
  IndexerTest,
  IndexerPatch,
  TrackersRequest,
  ClientsRequest,
  DirsQuery,
  LibraryOverlay,
  PlaybackOverlay,
} from "@skoop/contract";
import {
  clearClients,
  saveClients,
  saveIndexer as saveIndexerOf,
  saveLibrary,
  saveQuality,
  webIndexer as webIndexerOf,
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
  paths,
  putSetting,
  setIndexerEnabled,
  TRACKERS_KEY,
  qualityView,
} from "@skoop/core";
import * as v from "valibot";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { body, missing, query, urlOf } from "./http";
import { attemptAsync, fromSafe, errAsync, lift, type RA } from "@skoop/std/result";

// resolve() drops `..` and a trailing slash, so a root is stored one way.
const LibraryBody = v.pipe(
  LibraryOverlay,
  v.transform((o) => ({
    ...(o.movies !== undefined && { movies: o.movies.map((p) => resolve(p)) }),
    ...(o.series !== undefined && { series: o.series.map((p) => resolve(p)) }),
  })),
);

export const settingsRoutes = (ctx: Ctx, version: string) => {
  const { db, config, guard, respond, health } = ctx;
  // Last live test per indexer in this process; a save or a Test refreshes it.
  const checks = new Map<string, T.IndexerView["check"]>();
  const testIndexer = (name: string, spec: T.IndexerSpec): RA<T.IndexerView["check"]> =>
    lift(defaultTrackers(config, db)).andThen((trackers) =>
      attemptAsync("api", indexerFrom(name, spec, trackers).test()).andTee((check) => checks.set(name, check)),
    );
  const indexerViews = (): RA<T.IndexerView[]> =>
    lift(indexerEntries(config, db)).map((entries) => entries.map((e) => ({ ...e, check: checks.get(e.name) })));
  const webIndexer = (name: string) => lift(webIndexerOf(config, db, name));
  const saveIndexer = (p: v.InferOutput<typeof IndexerSave>): RA<T.IndexerView> =>
    lift(saveIndexerOf(config, db, p)).andThen((row) =>
      testIndexer(p.name, p.spec).map((check) => ({
        name: row.name,
        source: "web" as const,
        enabled: row.enabled,
        spec: row.spec,
        check,
      })),
    );
  const healthReport = (remote: boolean): RA<T.HealthReport> =>
    collectChecks({ config, db, daemonUp: true, remote }).map((all) => ({
      instance: {
        version,
        pid: process.pid,
        startedAt: health().startedAt,
        listen: config.daemon.listen,
        configFile: paths.configFile,
        dbFile: paths.db,
      },
      checks: all,
      at: Temporal.Now.instant().toString(),
    }));
  const trackersView = (): RA<T.TrackersView> =>
    lift(defaultTrackers(config, db)).map((trackers) => ({
      trackers,
      source: config.indexers.trackers.length ? "config" : "web",
    }));
  const libraryView_ = (): RA<T.LibraryView> => lift(libraryView(config, db));
  const qualityView_ = (): RA<T.QualityView> => lift(qualityView(config, db));
  const clientsView_ = (): RA<T.ClientsView> => lift(clientsView(config, db));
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
    "/api/indexers": {
      GET: guard("settings:read", () => respond(indexerViews())),
      POST: guard("settings:write", (req: Request) => respond(body(req, IndexerSave).andThen(saveIndexer))),
    },
    // A form being filled in (spec given) or a saved one by name.
    "/api/indexers/test": {
      POST: guard("settings:write", (req: Request) =>
        respond(
          body(req, IndexerTest).andThen((p) =>
            p.spec
              ? testIndexer(p.name, p.spec)
              : lift(indexerEntries(config, db)).andThen((entries) => {
                  const e = entries.find((x) => x.name === p.name);
                  return e ? testIndexer(e.name, e.spec) : errAsync(missing(`no indexer '${p.name}'`));
                }),
          ),
        ),
      ),
    },
    "/api/indexers/:name": {
      PATCH: guard("settings:write", (req: BunRequest<"/api/indexers/:name">) =>
        respond(
          webIndexer(req.params.name).andThen((e) =>
            body(req, IndexerPatch).andThen((p) =>
              p.spec
                ? saveIndexer({ name: e.name, spec: p.spec, enabled: p.enabled ?? e.enabled })
                : lift(setIndexerEnabled(db, e.name, p.enabled ?? e.enabled)).map((row): T.IndexerView => ({
                    ...e,
                    enabled: row?.enabled ?? e.enabled,
                    check: checks.get(e.name),
                  })),
            ),
          ),
        ),
      ),
      DELETE: guard("settings:write", (req: BunRequest<"/api/indexers/:name">) =>
        respond(
          webIndexer(req.params.name)
            .andThen((e) => lift(deleteIndexer(db, e.name)))
            .map((deleted) => ({ deleted })),
        ),
      ),
    },
    // `source` says where the list in force comes from; a list in config.toml is read-only here.
    "/api/settings/trackers": {
      GET: guard("settings:read", () => respond(trackersView())),
      PUT: guard("settings:write", (req: Request) =>
        respond(
          body(req, TrackersRequest)
            .andThen((p) =>
              config.indexers.trackers.length
                ? errAsync(invalid("trackers come from config.toml; edit them there", "trackers_from_config"))
                : lift(p.trackers.length ? putSetting(db, TRACKERS_KEY, p.trackers) : deleteSetting(db, TRACKERS_KEY)),
            )
            .andThen(trackersView),
        ),
      ),
    },
    // The external torrent client; none saved means builtin takes everything.
    "/api/settings/clients": {
      GET: guard("settings:read", () => respond(clientsView_())),
      PUT: guard("settings:write", (req: Request) =>
        respond(body(req, ClientsRequest).andThen((p) => saveClients(config, db, p))),
      ),
      DELETE: guard("settings:write", () => respond(clearClients(config, db))),
    },
    "/api/settings/quality": {
      GET: guard("settings:read", () => respond(qualityView_())),
      PUT: guard("settings:write", (req: Request) =>
        respond(body(req, QualityOverlay).andThen((p) => lift(saveQuality(config, db, p)))),
      ),
    },
    "/api/settings/playback": {
      // Read by anyone: Play now shows only while it is on.
      GET: guard("library:read", () => respond(lift(playbackView(config, db)))),
      PUT: guard("settings:write", (req: Request) =>
        respond(body(req, PlaybackOverlay).andThen((p) => lift(savePlayback(config, db, p)))),
      ),
    },
    "/api/settings/library": {
      GET: guard("settings:read", () => respond(libraryView_())),
      PUT: guard("settings:write", (req: Request) =>
        respond(body(req, LibraryBody).andThen((p) => saveLibrary(config, db, p))),
      ),
    },
    // Browsing the host's folders is the owner's business, like setting them.
    "/api/settings/library/dirs": {
      GET: guard("settings:write", (req: Request) =>
        respond(lift(query(req, DirsQuery)).andThen((q) => fromSafe(dirs(q.path)))),
      ),
    },
    // Local checks only unless ?remote: those call every configured service.
    "/api/health": {
      GET: guard("settings:read", (req: Request) => respond(healthReport(urlOf(req).searchParams.has("remote")))),
    },
  };
};
