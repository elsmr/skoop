import { access, constants } from "node:fs/promises";
import { buildAdapters, ffprobeCheck, subtitleProviders } from "../adapters";
import { type Config, hookUrl, paths } from "../config";
import type { Db } from "../db";
import { listFollows } from "../db";
import { freeBytes, gb, sameFilesystem } from "../plan/disk";
import { isStale } from "../plan/scope";
import { attemptAsync, fromSafe, okAsync, type RA } from "../result";
import type { Check } from "../types";
import { activeIndexers } from "./indexers";

// The live checks `skoop doctor` prints and Settings › System shows: every
// configured integration is exercised once. What needs a terminal or a look
// at the daemon from outside (service state, linger) stays in the cli.

const writable = (dir: string) =>
  attemptAsync("doctor", access(dir, constants.W_OK)).match(
    () => true,
    () => false,
  );

const dirCheck = (name: string, dir: string, minFreeGb: number): RA<Check> =>
  fromSafe(writable(dir)).andThen((ok) =>
    !ok
      ? okAsync({ name, ok: false, detail: `${dir} not writable or missing` })
      : freeBytes(dir).map((free) => ({
          name,
          ok: free === undefined || free >= minFreeGb * 1e9,
          detail: `${dir} · ${free === undefined ? "free space unknown" : `${gb(free)} free`}`,
        })),
  );

const hardlinkCheck = (config: Config): RA<Check[]> => {
  const dl = config.clients.transmission?.download_dir;
  if (config.handoff.strategy !== "hardlink" || !dl) return okAsync([]);
  return sameFilesystem(dl, config.library.movies)
    .orElse(() => okAsync(false))
    .map((same) => [
      {
        name: "hardlink",
        ok: same || "warn",
        detail: same
          ? "download dir and library share a filesystem"
          : "different filesystems: imports will copy (2x disk until seeded)",
      },
    ]);
};

// `daemonUp`: without one, hooks ping into the void — a warning, not a pass.
const hookChecks = (config: Config, daemonUp: boolean): RA<Check[]> =>
  fromSafe(
    Promise.all(
      buildAdapters(config).downloaders.map((d) =>
        d
          .hook(hookUrl(config))
          .status()
          .match(
            (s): Check =>
              !s.installed
                ? {
                    name: "hooks",
                    ok: "warn",
                    detail: `${d.name}: not installed — imports rely on inotify/reconcile; skoop init --hooks`,
                  }
                : s.problem
                  ? { name: "hooks", ok: false, detail: `${d.name}: ${s.problem}` }
                  : {
                      name: "hooks",
                      ok: daemonUp ? true : "warn",
                      detail: `${d.name} ${s.detail} → ${hookUrl(config)}${daemonUp ? "" : " (no daemon to receive them)"}`,
                    },
            (f): Check => ({ name: "hooks", ok: false, detail: `${d.name}: ${f.message}` }),
          ),
      ),
    ),
  );

// `remote: false` keeps to what this host can answer on its own — the web app
// shows that on load and calls the services only when asked.
export type DoctorInput = { config: Config; db: Db; daemonUp: boolean; remote: boolean };

export const collectChecks = ({ config, db, daemonUp, remote: withRemote }: DoctorInput): RA<Check[]> => {
  const a = buildAdapters(config);
  const { library, disk } = config;
  const indexers = activeIndexers(config, db).unwrapOr([]);
  const remote = withRemote
    ? Object.entries({
        downloaders: a.downloaders,
        players: a.players,
        metadata: a.metadata,
        indexers,
        subtitles: subtitleProviders(config),
        enrich: a.enrichers.filter((e) => e.name !== "subtitles"),
      }).flatMap(([group, xs]) => xs.map((x) => x.test().then((check) => ({ ...check, group }))))
    : [];
  // ffprobe only matters once subtitles are wanted; without it, embedded
  // tracks go unseen and the same language may be fetched again.
  const probe = subtitleProviders(config).length ? [{ ...ffprobeCheck(), group: "subtitles" }] : [];
  const noIndexers: Check[] = indexers.length
    ? []
    : [
        {
          name: "indexers",
          ok: false,
          detail: "none configured: add one in the web app (Settings › Indexers) or [indexers.custom.*] in config.toml",
          group: "indexers",
        },
      ];
  // A follow wanting something for weeks with nothing found is usually a
  // wrong title, a too-strict profile or dead indexers.
  const follows = listFollows(db, { state: "active" })
    .map((all) => all.filter((f) => isStale(f, config.follow.stale_days, Temporal.Now.instant())))
    .map((stale): Check[] =>
      stale.length
        ? [
            {
              name: "follows",
              ok: "warn",
              detail: `${stale.length} stale: ${stale.map((f) => `#${f.id}`).join(" ")} — skoop follow ls`,
              group: "local",
            },
          ]
        : [],
    )
    .unwrapOr([]);
  return dirCheck("movies", library.movies, disk.min_free_gb)
    .andThen((movies) => dirCheck("shows", library.shows, disk.min_free_gb).map((shows) => [movies, shows]))
    .andThen((dirs) => hardlinkCheck(config).map((hl) => [...dirs, ...hl]))
    .andThen((local) => hookChecks(config, daemonUp).map((hooks) => [...local, ...hooks]))
    .andThen((local) =>
      fromSafe(Promise.all(remote)).map((checks) => [
        ...[
          { name: "config", ok: true, detail: paths.configFile },
          { name: "db", ok: true, detail: paths.db },
          ...local,
        ].map((check) => ({ ...check, group: "local" })),
        ...checks,
        ...noIndexers,
        ...probe,
        ...follows,
      ]),
    );
};
