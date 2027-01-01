import { access, constants } from "node:fs/promises";
import { buildAdapters, ffprobeCheck, subtitleProviders } from "../adapters";
import { type Config, hookUrl, paths, TOKEN_NOTICE_DAYS, tokenDaysLeft } from "../config";
import type { Db } from "../db";
import { listFollows } from "../db";
import { freeBytes, gb, hardlinks, linksWithin } from "../plan/disk";
import { allRoots, overlapping } from "../plan/library";
import { isStale } from "../plan/scope";
import { type Check, type Downloader, type Group, GROUPS } from "@skoop/contract";
import { activeDownloaders } from "./clients";
import { activeIndexers } from "./indexers";
import { effectiveLibrary } from "./library";
import { attemptAsync, fromSafe, okAsync, type RA, ResultAsync } from "@skoop/std/result";

// The live checks `skoop doctor` prints and Settings › System series: every
// configured integration is exercised once. What needs a terminal or a look
// at the daemon from outside (service state, linger) stays in the cli.

const writable = (dir: string) =>
  attemptAsync("doctor", access(dir, constants.W_OK)).match(
    () => true,
    () => false,
  );

type RootState = { usable: boolean; room: boolean; detail: string };

const rootState = (dir: string, minFreeGb: number): RA<RootState> =>
  fromSafe(writable(dir)).andThen((ok) =>
    !ok
      ? okAsync({ usable: false, room: false, detail: `${dir} not writable or missing` })
      : freeBytes(dir).map((free) => ({
          usable: true,
          room: free === undefined || free >= minFreeGb * 1e9,
          detail: `${dir} · ${free === undefined ? "free space unknown" : `${gb(free)} free`}`,
        })),
  );

// One check per kind, over all its roots. A missing root fails it: titles on
// an unplugged drive would look absent and be fetched again. A full one only
// warns while another has room, since imports go there.
const dirCheck = (name: string, dirs: string[], minFreeGb: number): RA<Check> =>
  ResultAsync.combine(dirs.map((dir) => rootState(dir, minFreeGb))).map((states) => ({
    name,
    ok:
      !states.every((st) => st.usable) || !states.some((st) => st.room)
        ? false
        : states.every((st) => st.room) || "warn",
    detail: states.map((st) => st.detail).join("; "),
    required: true,
  }));

const overlapCheck = (library: Config["library"]): Check[] => {
  const pair = overlapping(allRoots(library));
  return pair
    ? [
        {
          name: "library",
          ok: false,
          detail: `${pair[0]} is inside ${pair[1]}; give each its own folder`,
          required: true,
        },
      ]
    : [];
};

const hardlinkCheck = (config: Config, library: Config["library"], downloaders: Downloader[]): RA<Check[]> =>
  config.handoff.strategy !== "hardlink"
    ? okAsync([])
    : fromSafe(
        Promise.all(
          downloaders.map((d) =>
            d
              .downloadDir()
              .andThen((dl) =>
                ResultAsync.combine(
                  allRoots(library).map((root) =>
                    hardlinks(dl, root)
                      .andThen((ok) =>
                        !ok && d.name === "builtin" && config.clients.builtin.per_drive
                          ? linksWithin(root)
                          : okAsync(ok),
                      )
                      .map((ok) => ({ root, ok })),
                  ),
                ).map((roots) => ({ dl, copies: roots.filter((r) => !r.ok).map((r) => r.root) })),
              )
              .match(
                ({ dl, copies }): Check[] => [
                  {
                    name: `hardlink (${d.name})`,
                    ok: copies.length === 0 || "warn",
                    detail:
                      copies.length === 0
                        ? "a download takes its space once in every library folder"
                        : `imports from ${dl} into ${copies.join(", ")} will copy (2x disk until seeded): another filesystem, or one without hardlinks (FAT, exFAT)`,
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

// Once the token is over, whoever is removed at the provider stays here.
const scimCheck = ({ auth }: Config): Check[] => {
  if (!auth.scim || !auth.oidc) return [];
  const left = tokenDaysLeft(auth.scim.token_expires);
  const last = auth.scim.token_expires.toString();
  const renew = `make a new one in the web app, Settings › Sign-in, give it to ${auth.oidc.name} too, then restart Skoop`;
  return [
    left < 0
      ? {
          name: "scim token",
          ok: false,
          detail: `expired on ${last}: people removed at ${auth.oidc.name} stay in Skoop; ${renew}`,
        }
      : left <= TOKEN_NOTICE_DAYS
        ? { name: "scim token", ok: "warn", detail: `works until ${last}; ${renew}` }
        : { name: "scim token", ok: true, detail: `works until ${last}` },
  ];
};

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
            detail: `${config.enrich.subtitles.languages.join(", ")} wanted, no site to fetch them from: add a key in the web app, Settings › Subtitle search`,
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
          detail: "none yet: add one in the web app, Settings › Indexers",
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
          ...grouped("setup", [{ name: "db", ok: true, detail: paths.db }, ...scimCheck(config), ...hooks]),
          ...grouped("download", hl),
          ...grouped("library", [...dirs, ...overlapCheck(library)]),
          ...checks,
          ...noIndexers,
          ...probe,
          ...noSubtitles,
          ...follows,
        ]),
      ),
    );
};

// One service with a key of its own, also when the order that would use it leaves it out.
export const checkService = (config: Config, name: string): RA<Check[]> => {
  const { metadata, players } = buildAdapters({
    ...config,
    metadata: { ...config.metadata, order: ["tmdb", "omdb", "mdblist"] },
  });
  const subtitles = subtitleProviders({ ...config.enrich.subtitles, providers: ["subdl", "opensubtitles"] });
  const named = [...metadata, ...players, ...subtitles].filter((s) => s.name === name);
  return fromSafe(Promise.all(named.map((s) => s.test())));
};

// Stable within a group, groups in pipeline order; the cli and the web app
// print in the order they receive.
export const byGroup = (checks: Check[]): Check[] => {
  const at = (c: Check) => (c.group ? GROUPS.indexOf(c.group) : GROUPS.length);
  return checks.toSorted((a, b) => at(a) - at(b));
};
