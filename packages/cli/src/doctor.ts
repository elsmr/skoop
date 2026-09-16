import { access, constants } from "node:fs/promises";
import {
  attemptAsync,
  buildAdapters,
  type Check,
  ffprobeCheck,
  freeBytes,
  fromSafe,
  gb,
  hookUrl,
  isStale,
  listFollows,
  okAsync,
  paths,
  type RA,
  sameFilesystem,
  subtitleProviders,
} from "@skoop/core";
import { type Command, type Ctx, EXIT, print } from "./main";
import type { Health } from "@skoop/api";
import { health, lingerHint } from "./service";
import { c, mark, section } from "./style";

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

const hardlinkCheck = (ctx: Ctx): RA<Check[]> => {
  const dl = ctx.config.clients.transmission?.download_dir;
  if (ctx.config.handoff.strategy !== "hardlink" || !dl) return okAsync([]);
  return sameFilesystem(dl, ctx.config.library.movies)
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

// Without a daemon nothing imports on its own; hooks without a daemon ping
// into the void.
const daemonCheck = (ctx: Ctx): RA<{ check: Check; up: boolean }> =>
  health(ctx)
    .andThen((h) => lingerHint().map((linger) => ({ h, linger })))
    .map(({ h, linger }) => ({ up: h !== undefined, check: daemonRow(ctx, h, linger) }));

const daemonRow = (ctx: Ctx, h: Health | undefined, linger: string | undefined): Check =>
  h
    ? {
        name: "daemon",
        ok: linger ? "warn" : true,
        detail: `pid ${h.pid} on ${ctx.config.daemon.listen}${h.lastPass ? `, last pass ${h.lastPass.reason} ${h.lastPass.at.slice(11, 19)}` : ""}${linger ? ` — ${linger}` : ""}`,
      }
    : {
        name: "daemon",
        ok: "warn",
        detail: `not running — imports wait for \`skoop daemon\`; register it: skoop service install`,
      };

const hookChecks = (ctx: Ctx, daemonUp: boolean): RA<Check[]> =>
  fromSafe(
    Promise.all(
      buildAdapters(ctx.config).downloaders.map((d) =>
        d
          .hook(hookUrl(ctx.config))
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
                      detail: `${d.name} ${s.detail} → ${hookUrl(ctx.config)}${daemonUp ? "" : " (no daemon to receive them)"}`,
                    },
            (f): Check => ({ name: "hooks", ok: false, detail: `${d.name}: ${f.message}` }),
          ),
      ),
    ),
  );

export const collectChecks = (ctx: Ctx): RA<Check[]> => {
  const a = buildAdapters(ctx.config);
  const { library, disk } = ctx.config;
  const remote = Object.entries({
    downloaders: a.downloaders,
    players: a.players,
    metadata: a.metadata,
    indexers: a.indexers,
    subtitles: subtitleProviders(ctx.config),
    enrich: a.enrichers.filter((e) => e.name !== "subtitles"),
  }).flatMap(([group, xs]) => xs.map((x) => x.test().then((check) => ({ ...check, group }))));
  // ffprobe only matters once subtitles are wanted; without it, embedded
  // tracks go unseen and the same language may be fetched again.
  const probe = subtitleProviders(ctx.config).length ? [{ ...ffprobeCheck(), group: "subtitles" }] : [];
  const noIndexers = a.indexers.length
    ? []
    : [
        {
          name: "indexers",
          ok: false,
          detail: "none configured: add [indexers.custom.*] or [indexers.torznab.*]",
          group: "indexers",
        },
      ];
  // A follow wanting something for weeks with nothing found is usually a
  // wrong title, a too-strict profile or dead indexers.
  const follows = listFollows(ctx.db, { state: "active" })
    .map((all) => all.filter((f) => isStale(f, ctx.config.follow.stale_days, Temporal.Now.instant())))
    .map((stale) =>
      stale.length
        ? [
            {
              name: "follows",
              ok: "warn" as const,
              detail: `${stale.length} stale: ${stale.map((f) => `#${f.id}`).join(" ")} — skoop follow ls`,
              group: "local",
            },
          ]
        : [],
    )
    .unwrapOr([]);
  return dirCheck("movies", library.movies, disk.min_free_gb)
    .andThen((movies) => dirCheck("shows", library.shows, disk.min_free_gb).map((shows) => [movies, shows]))
    .andThen((dirs) => hardlinkCheck(ctx).map((hl) => [...dirs, ...hl]))
    .andThen((local) =>
      daemonCheck(ctx).andThen(({ check, up }) => hookChecks(ctx, up).map((hooks) => [...local, check, ...hooks])),
    )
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

const row = (check: Check) =>
  `${check.ok === "warn" ? mark.warn : check.ok ? mark.ok : mark.fail} ${c.bold(check.name.padEnd(14))}${c.dim(check.detail ?? "")}`;

const summary = (checks: Check[]) => {
  const n = (pred: (ok: Check["ok"]) => boolean) => checks.filter((check) => pred(check.ok)).length;
  const warned = n((ok) => ok === "warn");
  const failed = n((ok) => ok === false);
  return [
    c.green(`${n((ok) => ok === true)} ok`),
    warned ? c.yellow(`${warned} warned`) : "",
    failed ? c.red(`${failed} failed`) : "",
  ]
    .filter(Boolean)
    .join(", ");
};

// Prints and returns the exit code: failure if any check is not ok (warn counts as ok).
export const reportChecks = (checks: Check[], json: boolean): number => {
  print(json, checks, () =>
    [
      ...Object.entries(Object.groupBy(checks, (check) => check.group ?? "other")).map(([group, xs]) =>
        section(group, (xs ?? []).map(row)).join("\n"),
      ),
      summary(checks),
    ].join("\n\n"),
  );
  return checks.every((check) => check.ok) ? EXIT.ok : EXIT.failure;
};

export const doctor: Command = {
  name: "doctor",
  summary: "check config, disks and every configured integration",
  description:
    "Runs a live test against every configured client, player, metadata provider and indexer. Exit 1 if any check fails.",
  examples: ["skoop doctor", "skoop doctor --json"],
  run: (ctx) => collectChecks(ctx).map((checks) => reportChecks(checks, ctx.json)),
};
