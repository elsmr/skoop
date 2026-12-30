import { API_LEVEL, type MediaItem } from "@skoop/contract";
import {
  cgroupUsage,
  gauge,
  utilization,
  type Config,
  type Db,
  type Images,
  ffprobe,
  listDownloads,
  log,
  type Pipeline,
  type Settings,
} from "@skoop/core";
import { media } from "./media";
import { oauth, type OAuthDeps } from "./oauth";
import { probeCache } from "./scan";
import { channel } from "./sse";
import type * as T from "@skoop/contract";
import { downloadHandlers, downloadRoutes } from "./downloads";
import { enrichHandlers } from "./enrich";
import { followHandlers } from "./follows";
import { mcpApi } from "./mcp";
import { type Handlers, opRoutes } from "./ops";
import { compressed, failure, missing, observe, observed } from "./http";
import { imageRoutes, localizer } from "./images";
import { itemsApi } from "./items";
import { mediaRoutes } from "./streams";
import { organizeHandlers } from "./organize";
import { otelApi, type OtlpRelay } from "./otel";
import { castApi } from "./cast";
import { scim } from "./scim";
import { settingsHandlers } from "./settings";
import { statusApi } from "./status";
import { userHandlers } from "./users";
import { watchHandlers } from "./watch";
import { webApp } from "./web";
import { errAsync, okAsync, type RA } from "@skoop/std/result";

export type ApiDeps = {
  pl: Pipeline;
  db: Db;
  // Its `config` is the one `pl` was made with.
  settings: Settings;
  // Where ffprobe results persist between runs; memory only when absent.
  probeCache?: string;
  // The web app's files by name (web/dist/embed.js), served at /; API only when absent.
  web?: Record<string, string>;
  // Posters and stills, fetched from the providers and served from disk.
  images: Images;
  // Fires after a hook advanced a download; the daemon echoes the new events.
  afterHook?: () => void;
  auth: Pick<OAuthDeps, "key" | "cliSecret" | "setupFile">;
  // Shown in Settings › System; the binary's package version and the embedded web app's.
  version?: string;
  webVersion?: string;
  // Announced on the LAN with the advert; no advert without it.
  serverId?: string;
  // Where the web app's telemetry is relayed; the web app exports nothing when absent.
  otlp?: OtlpRelay;
};

// What every route module is handed: the pipeline and stores, the auth guard,
// and the few things they share (the snapshot push, titles, health).
export type Ctx = {
  pl: Pipeline;
  db: Db;
  config: Config;
  settings: Settings;
  guard: ReturnType<typeof oauth>["guard"];
  respond: <V>(ra: RA<V>) => Promise<Response>;
  sse: ReturnType<typeof channel>;
  publish: () => void;
  item: (imdbId: MediaItem["imdbId"]) => RA<MediaItem>;
  essential: ReadonlySet<string>;
  health: (patch?: Partial<T.Health>) => T.Health;
  version: string;
  serverId?: string;
};

// Every route names the scope it needs; unlisted ones (/health, hooks, the
// page) are public. `/media` and `/events` are loaded by
// <video>/<img>/EventSource, which cannot send a header, so those also take
// `?access_token=` (RFC 6750 §2.3).
export const api = ({
  pl,
  db,
  settings,
  probeCache: cacheFile,
  web: webFiles,
  images: pictures,
  afterHook,
  auth,
  version = "dev",
  webVersion = "dev",
  serverId,
  otlp,
}: ApiDeps) => {
  const { config } = settings;
  const raw = channel(() =>
    auth_.pendingAsks().match(
      (asks) => asks.map((d) => ["device", d] as const),
      (f) => {
        log.failure(f);
        return [];
      },
    ),
  );
  const localize = localizer(pictures);
  const respond = <V>(ra: RA<V>) => ra.match((value) => Response.json(localize(value)), failure);
  const sse = { ...raw, publish: (event: string, data: unknown) => raw.publish(event, localize(data)) };
  const auth_ = oauth({ db, config, ...auth, onDevicePending: (d) => sse.publish("device", d) });
  const probe = ffprobe();
  const probes = probeCache(probe, cacheFile);
  const state: { health: T.Health } = {
    health: {
      apiLevel: API_LEVEL,
      pid: process.pid,
      startedAt: Temporal.Now.instant().toString(),
      hooks: 0,
      watching: [],
    },
  };
  const health = (patch: Partial<T.Health> = {}): T.Health => {
    state.health = { ...state.health, ...patch };
    return state.health;
  };
  const item = (imdbId: MediaItem["imdbId"]): RA<MediaItem> =>
    pl.meta.get(imdbId).andThen((i) => (i ? okAsync(i) : errAsync(missing(`${imdbId} not found`))));
  const essential = new Set(pl.enrichers.filter((e) => e.essential).map((e) => e.name));
  const files = media(pl, item, probes, probe);

  const status = statusApi({
    pl,
    db,
    config,
    settings,
    guard: auth_.guard,
    respond,
    sse,
    item,
    essential,
    health,
    version,
  });
  // Whatever changed the snapshot may have changed what is on disk: an import, a deleted episode.
  const publish = () => {
    status.publish();
    items.pushLibrary();
  };
  const ctx: Ctx = {
    pl,
    db,
    config,
    settings,
    guard: auth_.guard,
    respond,
    sse,
    item,
    essential,
    health,
    version,
    serverId,
    publish,
  };
  const items = itemsApi(ctx, files, probes, pictures);
  const { cast, handlers: castHandlers } = castApi(ctx, files, auth_.mediaToken);
  const web = webApp(webFiles, config);
  const otel = otelApi(ctx, otlp);
  const handlers: Handlers = {
    ...followHandlers(ctx),
    ...status.handlers,
    ...downloadHandlers(ctx),
    ...enrichHandlers(ctx, status.runView, files),
    ...items.handlers,
    ...organizeHandlers(ctx),
    ...watchHandlers(ctx),
    ...userHandlers(ctx),
    ...settingsHandlers(ctx, webVersion),
    ...castHandlers,
    ...otel.handlers,
  };
  const mcp = mcpApi({ db, handlers, authenticate: auth_.authenticate, at: auth_.at, localize, version });
  const routes = {
    ...web.routes,
    ...status.routes,
    ...downloadRoutes(ctx, afterHook),
    ...imageRoutes(ctx, pictures),
    ...mediaRoutes(ctx, files),
    ...opRoutes(ctx, handlers),
  };
  gauge("skoop.sse.clients", "Connected /events listeners", () => [{ value: sse.size() }]);
  gauge("skoop.streams.active", "ffmpeg processes serving viewers", () => [{ value: files.active() }]);
  gauge("skoop.cast.sessions", "Cast sessions", () => [{ value: cast.state().sessions.length }]);
  // `daemon` is Skoop's own process; `cgroup` adds every child it spawned
  // (ffmpeg, ffprobe), where the platform can tell (core adapters/process.ts).
  const cgroup = cgroupUsage();
  const daemonCpu = utilization(() => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1e6;
  });
  const cgroupCpu = utilization(() => cgroup?.()?.cpuSeconds);
  gauge("skoop.cpu.utilization", "CPU since the last export, as a fraction of one core", () =>
    [
      { value: daemonCpu(), attributes: { source: "daemon" } },
      { value: cgroupCpu(), attributes: { source: "cgroup" } },
    ].flatMap(({ value, attributes }) => (value === undefined ? [] : [{ value, attributes }])),
  );
  gauge("skoop.memory.usage", "Private (anon) memory in bytes where a cgroup is read, else the daemon's RSS", () => {
    const all = cgroup?.();
    return [
      { value: all?.daemonMemoryBytes ?? process.memoryUsage().rss, attributes: { source: "daemon" } },
      ...(all ? [{ value: all.memoryBytes, attributes: { source: "cgroup" } }] : []),
    ];
  });
  gauge("skoop.downloads", "Downloads by state", () =>
    Object.entries(Object.groupBy(listDownloads(db).unwrapOr([]), (j) => j.state)).map(([downloadState, js]) => ({
      value: js?.length ?? 0,
      attributes: { state: downloadState },
    })),
  );
  return {
    routes: {
      ...observe({
        ...compressed(routes),
        ...auth_.routes,
        ...scim({ db, config, at: auth_.at }).routes,
        ...mcp.routes,
      }),
      ...otel.relay,
    },
    fallback: observed("*", web.fallback),
    health,
    web: web.present,
    publish,
    // Printed by the daemon while nobody owns this install yet.
    setupToken: auth_.setupToken,
    close: () => {
      status.close();
      cast.close();
      files.close();
      probes.close();
      sse.close();
    },
  };
};

export type Api = ReturnType<typeof api>;
