import { watch as fsWatch } from "node:fs";
import { basename, join } from "node:path";
import { type Api, type ApiDeps, api } from "@skoop/api";
import type { Event, HookEvent, Download } from "@skoop/contract";
import {
  activeDownloaders,
  boot,
  builtinEngine,
  cliSecret,
  type Db,
  defaultTrackers,
  type Engine,
  eventsSince,
  formatSetupCode,
  images,
  getItem,
  getDownload,
  inSpan,
  instruments,
  lastEventId,
  log,
  listDownloads,
  paths,
  pruneAuth,
  pruneEvents,
  restartClocks,
  seconds,
  serverId,
  signingKey,
  LINK_PROBE,
  subtitleProviders,
  underTest,
  withTrackers,
} from "@skoop/core";
import { version as VERSION } from "../package.json";
import { version as WEB_VERSION } from "@skoop/web/package.json";
import { CLAIM_MSG, claimBanner, claimUrl } from "./claim";
import { ensureConfig, hooks, unhook } from "./init";
import { color } from "./style";
import { type Command, type Ctx, EXIT } from "./main";
import { health, install, logs, uninstall } from "./service";
import {
  attempt,
  errAsync,
  fail,
  type Failure,
  fromSafe,
  okAsync,
  type RA,
  ResultAsync,
  settle,
} from "@skoop/std/result";
import { relayTarget } from "./telemetry";

// The web build, when there is one: always in the compiled binary; in a
// source checkout only after `bun run build:web`, otherwise the daemon is
// API only.
const webFiles: RA<ApiDeps["web"]> = fromSafe(
  import("@skoop/web/dist/embed").then(
    (m) => m.default,
    () => undefined,
  ),
);

// One trailing run per burst: a completing torrent produces many events in
// quick succession (rename, chmod, per-file moves). A burst that never ends —
// a client writing for as long as it downloads — still runs every `maxMs`, so
// an episode finished early in a season pack is imported without waiting for the rest.
const debounce = (ms: number, maxMs: number, fn: () => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let burstAt: number | undefined;
  return () => {
    clearTimeout(timer);
    burstAt ??= Date.now();
    timer = setTimeout(
      () => {
        burstAt = undefined;
        fn();
      },
      Math.max(0, Math.min(ms, burstAt + maxMs - Date.now())),
    );
  };
};

const parseListen = (listen: string) => {
  const [hostname, port] = listen.split(":");
  return { hostname: hostname || "127.0.0.1", port: Number(port) || 5700 };
};

const WARN = /\.(failed|abandoned|stuck)$/;
// How long a settled download keeps its history for `download show`.
const EVENTS_KEPT = Temporal.Duration.from({ hours: 90 * 24 });

// The events table is the log of record; the daemon echoes anything new
// after each pass or hook, so `download` from another shell shows up here too.
const echoEvents = (db: Db, from: { id: number }) =>
  eventsSince(db, from.id).match(
    (events: Event[]) => {
      for (const e of events) {
        const download = e.downloadId === null ? undefined : getDownload(db, e.downloadId).unwrapOr(undefined);
        const item = download ? getItem(db, download.imdbId).unwrapOr(undefined) : undefined;
        const title = item ? `${item.title}${download?.episodeKey ? ` ${download.episodeKey}` : ""}` : undefined;
        const fields = { download: e.downloadId ?? undefined, title, ...e.payload };
        instruments.events().add(1, { type: e.type });
        if (WARN.test(e.type)) log.warn(e.type, fields);
        else log.info(e.type, fields);
      }
      const last = events.at(-1);
      if (last) from.id = last.id;
    },
    (f: Failure) => log.error("events", { scope: f.scope, err: f.message }),
  );

// The listen address is the single-instance lock, but the engine's own port
// would clash first, so a Skoop already holding it is asked before anything starts.
const vacant = (ctx: Ctx): RA<void> =>
  health(ctx).andThen((h) =>
    h
      ? errAsync(
          fail(
            "daemon",
            `another Skoop server (pid ${h.pid}) is already running on ${ctx.config.daemon.listen}; stop it, or change daemon.listen`,
            EXIT.taken,
          ),
        )
      : okAsync(undefined),
  );

const launch = (ctx: Ctx, once: boolean): RA<number> =>
  (once ? okAsync(undefined) : vacant(ctx)).andThen(() =>
    ResultAsync.combine([
      builtinEngine(ctx.config.clients.builtin, paths.dataDir),
      signingKey(paths.signingKey),
      cliSecret(paths.cliSecret),
      serverId(paths.serverId),
      webFiles,
    ]).andThen(([eng, key, secret, id, files]) =>
      start(ctx, eng, { key, cliSecret: secret, setupFile: paths.setupCode }, id, files, once),
    ),
  );

const onePass: Command = {
  name: "once",
  service: true,
  bootstrap: ensureConfig,
  summary: "one reconcile pass, then exit: for cron, or after a missed hook",
  description:
    "Imports anything finished downloading, finishes anything done seeding and fails downloads whose torrent vanished, then exits. Idempotent. The running daemon does this at startup and every daemon.reconcile_min.",
  run: (ctx) => launch(ctx, true),
};

export const daemon: Command = {
  name: "daemon",
  service: true,
  bootstrap: ensureConfig,
  summary: "run the background service; install it, follow its logs, set up client hooks",
  description:
    "Listens on daemon.listen for hook pings from the torrent client, watches every client's download directory, and reconciles all active downloads at startup and every daemon.reconcile_min minutes as a safety net for anything the events missed. Logs are logfmt when piped or under systemd, coloured on a terminal.",
  subcommands: [install, uninstall, logs, onePass, hooks, unhook],
  options: {
    attached: {
      type: "boolean",
      default: false,
      description: "stop when stdin closes: for an app that runs the daemon as its child",
    },
  },
  examples: ["skoop daemon", "skoop daemon install", "skoop daemon logs", "skoop daemon hooks"],
  run: (ctx) => launch(ctx, false),
};

// rqbit forgets its torrents between runs; the downloads table is what to re-add.
// Runs before every pass, not just at startup: an add that failed (metadata
// timeout, .torrent URL down) is tried again rather than the download written off.
// An imported download whose data was moved away has nothing left to seed.
const restore = (ctx: Ctx, eng: Engine): RA<string[]> => {
  // Fake torrents are not announced to real trackers.
  const trackers = underTest() ? [] : defaultTrackers(ctx.config, ctx.db).unwrapOr([]);
  return listDownloads(ctx.db, ["downloading", "imported"]).asyncAndThen((downloads) =>
    settle(
      downloads
        .filter((j) => j.client === "builtin" && (j.state === "downloading" || ctx.config.handoff.strategy !== "move"))
        .map((j) =>
          // The engine's id for a torrent is its info hash, which the release may not have had.
          eng.restore(withTrackers({ ...j.release, infoHash: j.release.infoHash || j.clientId }, trackers), {
            seedRatio: ctx.config.handoff.seed_ratio,
            dir: j.downloadDir ?? undefined,
          }),
        ),
      log.failure,
    ),
  );
};

const start = (
  ctx: Ctx,
  eng: Engine | undefined,
  auth: ApiDeps["auth"],
  id: string,
  web: ApiDeps["web"],
  once: boolean,
): RA<number> => {
  const pictures = images(join(paths.dataDir, "images"), ctx.config.images);
  // The in-process engine was down with the daemon; external clients kept going.
  if (eng) restartClocks(ctx.db, "builtin").mapErr(log.failure);
  const { adapters, pipeline: pl } = boot(ctx.config, ctx.db, eng, pictures);
  const names = <T extends { name: string }>(xs: T[]) => xs.map((x) => x.name);
  log.info("starting", {
    version: VERSION,
    pid: process.pid,
    log_level: log.enabled("debug") ? "debug" : "info",
    telemetry: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
    config: paths.configFile,
    clients: names(adapters.downloaders),
    players: names(adapters.players),
    enrichers: names(adapters.enrichers),
    subtitle_providers: names(subtitleProviders(ctx.config.enrich.subtitles)),
  });
  // Software always works; a GPU that does not open still deserves a line.
  void fromSafe(adapters.hwaccel.test()).map((h) =>
    (h.ok === true ? log.info : log.warn)("hwaccel", { detail: h.detail }),
  );
  const reconcile = ctx.config.daemon.reconcile_min;
  const intervalMs = reconcile.total("milliseconds");
  const cursor = { id: lastEventId(ctx.db).unwrapOr(0) };
  const echo = () => {
    echoEvents(ctx.db, cursor);
    a.publish();
  };
  const a: Api = api({
    pl,
    db: ctx.db,
    settings: ctx.settings,
    probeCache: join(paths.dataDir, "probes.json"),
    web,
    images: pictures,
    afterHook: echo,
    auth,
    version: VERSION,
    webVersion: WEB_VERSION,
    serverId: id,
    // The web app loads its telemetry SDK only when this is set: debug, and exporting.
    otlp: log.enabled("debug") ? relayTarget() : undefined,
  });

  const pass = (reason: string) => {
    const began = performance.now();
    return inSpan("reconcile", { attributes: { "skoop.reason": reason } }, (span) => {
      pruneAuth(ctx.db).mapErr(log.failure);
      pruneEvents(ctx.db, Temporal.Now.instant().subtract(EVENTS_KEPT)).mapErr(log.failure);
      return (eng ? restore(ctx, eng) : okAsync([]))
        .andThen(() => pl.processAll())
        .andTee((downloads) => span.setAttribute("skoop.downloads.active", downloads.length));
    })
      .andTee(() => instruments.reconcile().record(seconds(began), { "skoop.reason": reason }))
      .match(
        (downloads: Download[]) => {
          const changed = downloads.filter((j) => Temporal.Now.instant().since(j.updatedAt).total("seconds") < 5);
          a.health({ lastPass: { at: Temporal.Now.instant().toString(), reason, active: downloads.length } });
          log[changed.length ? "info" : "debug"]("reconcile", {
            reason,
            active: downloads.length,
            advanced: changed.length,
            ms: Math.round(performance.now() - began),
          });
          echo();
        },
        (f) => log.error("reconcile failed", { reason, scope: f.scope, err: f.message }),
      );
  };

  if (once) return fromSafe(pass("once").then(() => eng?.stop())).map(() => EXIT.ok);

  // The listen port doubles as the single-instance lock.
  const server = attempt("daemon", () =>
    Bun.serve({
      ...parseListen(ctx.config.daemon.listen),
      routes: a.routes,
      fetch: a.fallback,
      // A handler that threw instead of returning a failure; Bun would answer 500 without a word.
      error: (e) => {
        log.error("handler threw", { err: e.message, stack: e.stack });
        return new Response("internal error", { status: 500 });
      },
    }),
  ).mapErr((f) => ({
    ...f,
    message: `cannot listen on ${ctx.config.daemon.listen}: ${f.message} (${
      ctx.settings.view().settings.find((s) => s.key === "daemon.listen")?.source === "web"
        ? "saved in the web app; SKOOP_DAEMON__LISTEN overrides it"
        : "change daemon.listen"
    })`,
    cause: f.cause instanceof Error && "code" in f.cause && f.cause.code === "EADDRINUSE" ? EXIT.taken : f.cause,
  }));

  // A client saved from the web app later is watched from the next start;
  // hooks and the reconcile timer cover it until then.
  const dirs: RA<string[]> = settle(
    activeDownloaders(ctx.config, ctx.db, adapters.downloaders)
      .unwrapOr(adapters.downloaders)
      .map((d) => d.downloadDir()),
    log.failure,
  );

  const trigger = debounce(3_000, 10_000, () => void fromSafe(pass("fs event")));
  // Skoop's own probe for hardlinks is no news: a pass makes one, so it would
  // start the next.
  const onFile = (_: string, file: string | null) => {
    if (!file || !basename(file).startsWith(LINK_PROBE)) trigger();
  };
  // A dir that cannot be watched (network mount, inotify limit) is a
  // warning: hooks and the timer still cover it. Errors after setup
  // (a client's temp file vanishing mid-scan, EACCES on a subdir) must not
  // take the process down either.
  const watchAll = (ds: string[]) =>
    ds.flatMap((dir) =>
      attempt("daemon", () => fsWatch(dir, { recursive: true }, onFile)).match(
        (w) => {
          w.on("error", (e) => log.warn("watch error", { dir, err: e.message }));
          log.info("watching", { dir });
          return [w];
        },
        (f) => {
          log.warn("cannot watch", { dir, err: f.message });
          return [];
        },
      ),
    );

  // In-process torrent edges are hooks without the curl round-trip.
  const onEdge = (key: string, event: HookEvent) =>
    void inSpan("engine event", { attributes: { "skoop.torrent": key, "skoop.hook": event } }, () =>
      pl.onHook("builtin", key, event),
    )
      .map((download) => {
        log.debug("engine event", { key, event, download: download?.id });
        echo();
      })
      .orTee((f) => log.error("engine event failed", { key, event, scope: f.scope, err: f.message }));

  return server.asyncAndThen((srv) =>
    dirs.andThen((ds) => {
      const watchers = watchAll(ds);
      a.health({ watching: ds });
      const timer = setInterval(() => void fromSafe(pass("timer")), intervalMs);
      log.info("listening", {
        url: `http://${srv.hostname}:${srv.port}`,
        reconcile_min: reconcile.total("minutes"),
        web: a.web,
      });
      const setup = a.setupToken();
      if (setup) {
        const url = claimUrl(ctx.config, setup);
        // Logfmt keeps one line; on a terminal the code gets a block of its own
        // (not console.error: Bun paints that red on a TTY).
        if (color) process.stderr.write(claimBanner(formatSetupCode(setup), url));
        else log.warn(CLAIM_MSG, { code: formatSetupCode(setup), url });
      }
      const unwatch = eng?.watch(onEdge);
      void fromSafe(pass("startup"));
      return fromSafe(
        new Promise<number>((resolve) => {
          const stopping = { done: false };
          const stop = (signal: string) => {
            if (stopping.done) return;
            stopping.done = true;
            log.info("stopping", { signal });
            clearInterval(timer);
            unwatch?.();
            for (const w of watchers) w.close();
            a.close();
            void srv.stop().catch(() => {});
            void fromSafe(eng ? eng.stop() : Promise.resolve()).map(() => resolve(EXIT.ok));
          };
          process.once("SIGINT", () => stop("SIGINT"));
          process.once("SIGTERM", () => stop("SIGTERM"));
          // A parent that dies without signalling (crash, kill -9) still closes the pipe.
          if (ctx.flags.attached === true) {
            process.stdin.once("end", () => stop("stdin closed"));
            process.stdin.resume();
          }
        }),
      );
    }),
  );
};
