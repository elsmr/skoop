import { access, constants } from "node:fs/promises";
import { buildAdapters, ffprobeCheck, subtitleProviders } from "../adapters";
import { type Config, hookUrl, paths } from "../config";
import type { Db } from "../db";
import { listFollows } from "../db";
import { freeBytes, gb, sameFilesystem } from "../plan/disk";
import { isStale } from "../plan/scope";
import { type Check, type Downloader, type Group, GROUPS } from "@skoop/contract";
import { activeDownloaders } from "./clients";
import { activeIndexers } from "./indexers";
import { effectiveLibrary } from "./library";
import { attemptAsync, fromSafe, okAsync, type RA } from "@skoop/std/result";

// The live checks `skoop doctor` prints and Settings › System series: every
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
      ? okAsync({ name, ok: false, detail: `${dir} not writable or missing`, required: true })
      : freeBytes(dir).map((free) => ({
          name,
          ok: free === undefined || free >= minFreeGb * 1e9,
          detail: `${dir} · ${free === undefined ? "free space unknown" : `${gb(free)} free`}`,
          required: true,
        })),
  );

const hardlinkCheck = (config: Config, library: Config["library"], downloaders: Downloader[]): RA<Check[]> =>
  config.handoff.strategy !== "hardlink"
    ? okAsync([])
    : fromSafe(
        Promise.all(
          downloaders.map((d) =>
            d
              .downloadDir()
              .andThen((dl) => sameFilesystem(dl, library.movies).map((same) => ({ dl, same })))
              .match(
                ({ dl, same }): Check[] => [
                  {
                    name: `hardlink (${d.name})`,
                    ok: same || "warn",
                    detail: same
                      ? `${dl} shares a filesystem with the library`
                      : `${dl} is on another filesystem than the library: imports will copy (2x disk until seeded)`,
                  },
                ],
                () => [],
              ),
          ),
        ),
      ).map((xs) => xs.flat());

// `daemonUp`: without one, hooks ping into the void — a warning, not a pass.
const hookChecks = (config: Config, daemonUp: boolean, downloaders: Downloader[]): RA<Check[]> =>
  fromSafe(
    Promise.all(
      downloaders.map((d) =>
        d
          .hook(hookUrl(config))
          .status()
          .match(
            (s): Check =>
              !s.installed
                ? {
                    name: "hooks",
                    ok: "warn",
                    detail: `${d.name}: not installed — imports rely on inotify/reconcile; skoop daemon hooks`,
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
  const { disk } = config;
  const library = effectiveLibrary(config, db).unwrapOr(config.library);
  const indexers = activeIndexers(config, db).unwrapOr([]);
  const downloaders = activeDownloaders(config, db, a.downloaders).unwrapOr(a.downloaders);
  const tested = (group: Group, xs: { test(): Promise<Check> }[]) =>
    xs.map((x) => x.test().then((check): Check => ({ ...check, group })));
  const remote = withRemote
    ? [
        ...tested("find", a.metadata),
        ...tested("find", indexers),
        ...tested("download", downloaders),
        ...tested("library", a.players),
        ...tested("media", subtitleProviders(config.enrich.subtitles)),
        ...tested(
          "media",
          a.enrichers.filter((e) => e.name !== "subtitles"),
        ),
      ]
    : [];
  // The GPU is this host's business, so it is answered without `remote`.
  const local = tested("media", [a.hwaccel]);
  // ffprobe only matters once subtitles are wanted; without it, embedded
  // tracks go unseen and the same language may be fetched again.
  const probe: Check[] = subtitleProviders(config.enrich.subtitles).length
    ? [{ ...ffprobeCheck(), group: "media" }]
    : [];
  // Without a provider the subtitles enricher never runs, and nothing else says so.
  const noSubtitles: Check[] =
    config.enrich.subtitles.languages.length && !subtitleProviders(config.enrich.subtitles).length
      ? [
          {
            name: "subtitles",
            ok: "warn",
            detail: `${config.enrich.subtitles.languages.join(", ")} wanted, no provider to fetch them: add [enrich.subtitles.subdl] api_key (free at subdl.com) or [enrich.subtitles.opensubtitles]`,
            group: "media",
          },
        ]
      : [];
  const noIndexers: Check[] = indexers.length
    ? []
    : [
        {
          name: "indexers",
          ok: false,
          detail: "none configured: add one in the web app (Settings › Indexers) or [indexers.*] in config.toml",
          group: "find",
          required: true,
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
              group: "find",
            },
          ]
        : [],
    )
    .unwrapOr([]);
  const grouped = (group: Group, xs: Check[]): Check[] => xs.map((check) => ({ ...check, group }));
  return dirCheck("movies", library.movies, disk.min_free_gb)
    .andThen((movies) => dirCheck("series", library.series, disk.min_free_gb).map((shows) => [movies, shows]))
    .andThen((dirs) => hardlinkCheck(config, library, downloaders).map((hl) => ({ dirs, hl })))
    .andThen((x) => hookChecks(config, daemonUp, downloaders).map((hooks) => ({ ...x, hooks })))
    .andThen(({ dirs, hl, hooks }) =>
      fromSafe(Promise.all([...local, ...remote])).map((checks) =>
        byGroup([
          ...grouped("setup", [
            { name: "config", ok: true, detail: paths.configFile },
            { name: "db", ok: true, detail: paths.db },
            ...hooks,
          ]),
          ...grouped("download", hl),
          ...grouped("library", dirs),
          ...checks,
          ...noIndexers,
          ...probe,
          ...noSubtitles,
          ...follows,
        ]),
      ),
    );
};

// Stable within a group, groups in pipeline order; the cli and the web app
// print in the order they receive.
export const byGroup = (checks: Check[]): Check[] => {
  const at = (c: Check) => (c.group ? GROUPS.indexOf(c.group) : GROUPS.length);
  return checks.toSorted((a, b) => at(a) - at(b));
};
