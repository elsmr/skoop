import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import type { TorrentStats } from "rqbit-napi";
import * as v from "valibot";
import { CLIENTS, readCliSecret } from "../../auth";
import { paths } from "../../config";
import { attemptAsync, err, errAsync, fail, fromSafe, ok, okAsync, parse, type RA, settle } from "../../result";
import { type Downloader, type Hook, type HookEvent, Release, type Torrent } from "../../types";
import { toCheck } from "../check";

export type BuiltinCfg = { download_dir: string; listen_port?: number };

const SCOPE = "builtin";
const MIB = 1024 * 1024;

// One torrent's identity across daemon restarts: rqbit's per-session ids are
// not stable, the release's info hash is.
export const keyOf = (r: Release): string | undefined =>
  (r.infoHash ?? /urn:btih:([0-9a-z]{32,40})/i.exec(r.magnet ?? "")?.[1])?.toLowerCase();

// rqbit ignores a magnet's x.pe peer hints; pass them along explicitly.
const peersOf = (magnet: string | undefined) =>
  magnet === undefined ? undefined : new URL(magnet).searchParams.getAll("x.pe");

const hook: Hook = {
  install: () => okAsync([]),
  uninstall: () => okAsync(undefined),
  status: () => okAsync({ installed: true, detail: "in-process" }),
};

const filesUnder = (root: string, name: string): Promise<string[]> =>
  readdir(join(root, name), { recursive: true, withFileTypes: true }).then(
    (ds) => ds.filter((d) => d.isFile()).map((d) => join(relative(root, d.parentPath), d.name)),
    () => [name],
  );

export type Engine = {
  add(release: Release, opts: { seedRatio: number; downloadDir?: string }): RA<string>;
  list(): RA<Torrent[]>;
  remove(key: string, deleteData: boolean): RA<void>;
  test(): Promise<string>;
  // Polls for downloaded/seeded edges. The first poll only takes a baseline:
  // whatever was already finished at startup is the reconcile pass's job.
  watch(onEvent: (key: string, event: HookEvent) => void, everyMs?: number): () => void;
  stop(): Promise<void>;
};

type Entry = { id: number; seedRatio: number };

// Loaded here, not at the top: the native binding needs a recent glibc, and
// every CLI command imports this module whether or not the engine is used.
export const engine = (cfg: BuiltinCfg, dhtFile: string): RA<Engine> =>
  attemptAsync(SCOPE, import("rqbit-napi"))
    .andThen(({ RqbitSession }) =>
      attemptAsync(
        SCOPE,
        RqbitSession.create(cfg.download_dir, {
          listenPort: cfg.listen_port,
          fastresume: true,
          disableDhtPersistence: false,
          dhtConfigFilename: dhtFile,
        }),
      ),
    )
    .map((session) => {
      const entries = new Map<string, Entry>();

      const toTorrent = (key: string, e: Entry, s: TorrentStats, files: string[]): Torrent => {
        const ratio = s.totalBytes > 0 ? s.uploadedBytes / s.totalBytes : 0;
        return {
          clientId: key,
          name: s.name,
          hash: key,
          progress: s.totalBytes > 0 ? s.downloadedBytes / s.totalBytes : 0,
          rateDown: s.downloadSpeed * MIB,
          sizeBytes: s.totalBytes,
          ratio,
          downloaded: s.finished,
          seeded: s.finished && ratio >= e.seedRatio,
          downloadDir: cfg.download_dir,
          files,
        };
      };

      const one = (key: string, e: Entry): RA<Torrent | undefined> =>
        attemptAsync(SCOPE, session.getTorrentStats(e.id)).andThen((s) =>
          s
            ? fromSafe(filesUnder(cfg.download_dir, s.name)).map((files) => toTorrent(key, e, s, files))
            : okAsync(undefined),
        );

      const list = (): RA<Torrent[]> =>
        settle([...entries].map(([key, e]) => one(key, e))).map((ts) =>
          ts.filter((t): t is Torrent => t !== undefined),
        );

      const stop = () => session.stop();

      return {
        // overwrite is rqbit's "may reuse files already on disk", which a
        // re-add after restart and a hardlinked import both rely on.
        add: (release, opts) => {
          const key = keyOf(release);
          const source = release.magnet ?? release.url;
          if (!key) return errAsync(fail(SCOPE, `no info hash for ${release.title}`));
          if (!source) return errAsync(fail(SCOPE, "release has neither magnet nor url"));
          if (entries.has(key)) return okAsync(key);
          return attemptAsync(
            SCOPE,
            session.addTorrent(source, {
              outputFolder: opts.downloadDir,
              overwrite: true,
              initialPeers: peersOf(release.magnet),
            }),
          ).map((id) => {
            entries.set(key, { id, seedRatio: opts.seedRatio });
            return key;
          });
        },
        list,
        remove: (key, deleteData) => {
          const e = entries.get(key);
          if (!e) return okAsync(undefined);
          return attemptAsync(SCOPE, session.deleteTorrent(e.id, deleteData)).map(() => {
            entries.delete(key);
          });
        },
        test: () =>
          Promise.resolve(session.getSessionStats()).then(
            (s) =>
              `rqbit in-process · ${entries.size} torrents · ↓ ${s.downloadSpeed.toFixed(1)} ↑ ${s.uploadSpeed.toFixed(1)} MiB/s`,
          ),
        watch: (onEvent, everyMs = 2_000) => {
          const seen = new Map<string, { downloaded: boolean; seeded: boolean }>();
          const state = { primed: false };
          const tick = () =>
            void list().map((ts) => {
              for (const t of ts) {
                const prev = seen.get(t.clientId);
                if (state.primed && t.downloaded && !prev?.downloaded) onEvent(t.clientId, "downloaded");
                if (state.primed && t.seeded && !prev?.seeded) onEvent(t.clientId, "seeded");
                seen.set(t.clientId, { downloaded: t.downloaded, seeded: t.seeded });
              }
              state.primed = true;
            });
          const timer = setInterval(tick, everyMs);
          tick();
          return () => clearInterval(timer);
        },
        stop,
      };
    });

// The daemon's half: the engine lives in this process.
export const builtinLocal = (eng: Engine, cfg: BuiltinCfg): Downloader => ({
  name: SCOPE,
  add: eng.add,
  list: eng.list,
  remove: eng.remove,
  hook: () => hook,
  downloadDir: () => okAsync(cfg.download_dir),
  test: () => toCheck(SCOPE, fromSafe(eng.test()), (d) => d),
});

const TorrentWire = v.object({
  clientId: v.string(),
  name: v.string(),
  hash: v.string(),
  progress: v.number(),
  rateDown: v.optional(v.number()),
  sizeBytes: v.optional(v.number()),
  ratio: v.number(),
  downloaded: v.boolean(),
  seeded: v.boolean(),
  downloadDir: v.string(),
  files: v.array(v.string()),
});
export const ClientAdd = v.object({ release: Release, seedRatio: v.number(), downloadDir: v.optional(v.string()) });

const TokenWire = v.object({ access_token: v.string(), expires_in: v.number() });

// Every other process's half: the CLI reaches the engine through the daemon,
// as the `skoop-cli` OAuth client (client_credentials, RFC 6749 §4.4); the
// secret is the file the daemon wrote for exactly this.
export const builtinRemote = (listen: string, cfg: BuiltinCfg): Downloader => {
  const base = `http://${listen}/api/client/torrents`;
  const unreachable = () =>
    fail(
      SCOPE,
      `daemon at ${listen} not reachable; the builtin client runs inside it (skoop daemon, or skoop service install)`,
    );
  const http = <T>(url: string, schema: v.GenericSchema<unknown, T>, init?: RequestInit): RA<T> =>
    attemptAsync(SCOPE, fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }))
      .mapErr(unreachable)
      .andThen((res) =>
        res.ok
          ? attemptAsync<unknown>(SCOPE, res.json()).andThen(parse(SCOPE, schema))
          : attemptAsync(SCOPE, res.text()).andThen((t) => err(fail(SCOPE, `daemon: HTTP ${res.status} ${t}`))),
      );
  const cache: { token?: string; until: number } = { until: 0 };
  const token = (): RA<string> =>
    cache.token && Date.now() < cache.until
      ? okAsync(cache.token)
      : readCliSecret(paths.cliSecret)
          .mapErr(() => fail(SCOPE, `${paths.cliSecret} missing; the daemon writes it at start`))
          .andThen((secret) =>
            http(`http://${listen}/oauth/token`, TokenWire, {
              method: "POST",
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Authorization: `Basic ${btoa(`${CLIENTS.cli.id}:${secret}`)}`,
              },
              body: new URLSearchParams({ grant_type: "client_credentials", scope: CLIENTS.cli.scopes.join(" ") }),
            }),
          )
          .map((t) => {
            cache.token = t.access_token;
            cache.until = Date.now() + (t.expires_in - 30) * 1000;
            return t.access_token;
          });
  const call = <T>(url: string, schema: v.GenericSchema<unknown, T>, init: RequestInit = {}): RA<T> =>
    token().andThen((bearer) =>
      http(url, schema, { ...init, headers: { ...init.headers, Authorization: `Bearer ${bearer}` } }),
    );
  return {
    name: SCOPE,
    add: (release, opts) =>
      call(base, v.object({ clientId: v.string() }), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ release, ...opts }),
      }).map((r) => r.clientId),
    list: () => call(base, v.array(TorrentWire)),
    remove: (key, deleteData) =>
      call(`${base}/${encodeURIComponent(key)}${deleteData ? "" : "?keepFiles"}`, v.unknown(), {
        method: "DELETE",
      }).map(() => undefined),
    hook: () => hook,
    downloadDir: () => okAsync(cfg.download_dir),
    test: () =>
      toCheck(
        SCOPE,
        attemptAsync(SCOPE, fetch(`http://${listen}/health`, { signal: AbortSignal.timeout(3_000) }))
          .mapErr(unreachable)
          .andThen((res) => (res.ok ? ok(undefined) : err(fail(SCOPE, `daemon: HTTP ${res.status}`)))),
        () => `via daemon at ${listen} · downloads to ${cfg.download_dir}`,
      ),
  };
};
