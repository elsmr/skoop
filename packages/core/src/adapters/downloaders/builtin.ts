import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { patient, replaceFile } from "../../files";
import type { TorrentFile as RqbitFile, TorrentStats } from "@skoop/rqbit";
import * as v from "valibot";
import { log } from "../../log";
import { daemonClient } from "../daemon";
import { underTest } from "../http";
import {
  type Downloader,
  type Hook,
  type HookEvent,
  Release,
  type Swarm,
  Torrent,
  type TorrentReader,
} from "@skoop/contract";
import { toCheck } from "../check";
import { fetchTorrent, hexOf, infoHashOf, keyOf } from "./torrent";
import {
  attemptAsync,
  err,
  errAsync,
  fail,
  failure,
  fromSafe,
  ok,
  okAsync,
  present,
  type RA,
  settle,
} from "@skoop/std/result";

export type BuiltinCfg = {
  download_dir: string;
  listen_port?: number;
  download_kbs?: number;
  upload_kbs?: number;
  trackers?: string[];
};

const SCOPE = "builtin";
const MIB = 1024 * 1024;

// rqbit ignores a magnet's x.pe peer hints; pass them along explicitly.
const peersOf = (magnet: string | Buffer) =>
  typeof magnet === "string" && URL.canParse(magnet) ? new URL(magnet).searchParams.getAll("x.pe") : undefined;

const trackersOf = (magnet: string | undefined) =>
  magnet && URL.canParse(magnet) ? new URL(magnet).searchParams.getAll("tr") : [];

const hook: Hook = {
  install: () => okAsync([]),
  uninstall: () => okAsync(undefined),
  status: () => okAsync({ installed: true, detail: "in-process" }),
};

// rqbit lists files relative to the torrent's own folder, which it makes
// under the download dir only for a torrent of two or more files.
const pathOf = (name: string, files: RqbitFile[], path: string) => (files.length < 2 ? path : join(name, path));

const filesOf = (name: string, files: RqbitFile[]): Torrent["files"] =>
  files.map((f) => ({
    path: pathOf(name, files, f.path),
    bytes: f.length,
    doneBytes: f.doneBytes,
  }));

// librqbit counts the bytes each peer sent but keeps no rate, so a rate is
// the bytes since the previous look. Looks closer than a second (two views
// polling) share the last rates rather than divide by almost nothing; one
// older than `STALE_LOOK_MS` is too old to average over.
const STALE_LOOK_MS = 15_000;
export type PeerLook = { at: number; bytes: Map<string, number>; rates: Map<string, number> };
export const peerLook = (
  prev: PeerLook | undefined,
  at: number,
  peers: { addr: string; fetchedBytes: number }[],
): PeerLook => {
  if (prev && at - prev.at < 1_000) return prev;
  const base = prev && at - prev.at <= STALE_LOOK_MS ? prev : undefined;
  return {
    at,
    bytes: new Map(peers.map((p) => [p.addr, p.fetchedBytes])),
    rates: new Map(
      peers.flatMap((p) => {
        const before = base?.bytes.get(p.addr);
        return base && before !== undefined
          ? [[p.addr, (Math.max(0, p.fetchedBytes - before) * 1000) / (at - base.at)] as const]
          : [];
      }),
    ),
  };
};

// `dir` instead of download_dir; rqbit does not remember it across restarts.
type AddOpts = { seedRatio: number; dir?: string };

export type Engine = {
  // Returns once rqbit has the torrent or `graceMs` has passed, whichever is
  // first; a torrent still fetching its metadata then lists as queued.
  add(release: Release, opts: AddOpts): RA<string>;
  // `add` for a download the db already has: a failure keeps the torrent listed
  // as queued (so reconcile does not take it for vanished) and the next
  // `restore` tries again.
  restore(release: Release, opts: AddOpts): RA<string>;
  list(): RA<Torrent[]>;
  swarm(key: string): RA<Swarm>;
  open(key: string, path: string, opts?: { background?: boolean }): RA<TorrentReader>;
  reannounce(key: string, opts?: { automatic?: boolean }): RA<void>;
  addPeer(key: string, addr: string): RA<boolean>;
  remove(key: string, deleteData: boolean): RA<void>;
  pause(key: string, paused: boolean): RA<void>;
  test(): Promise<string>;
  // Polls for downloaded/seeded edges. The first poll only takes a baseline:
  // whatever was already finished at startup is the reconcile pass's job.
  watch(onEvent: (key: string, event: HookEvent) => void, everyMs?: number): () => void;
  stop(): Promise<void>;
};

// `paused` lives here: rqbit's stats do not say whether a torrent is live.
// `adding` while an addTorrent call for it is outstanding.
type Entry = {
  id: number | undefined;
  seedRatio: number;
  release: Release;
  dir?: string;
  paused?: boolean;
  adding?: boolean;
};

export type Timings = { graceMs?: number; attemptMs?: number };

// Loaded here, not at the top: the native binding needs a recent glibc, and
// every CLI command imports this module whether or not the engine is used.
// Like qBittorrent: a random port chosen once and kept, so a router rule
// made for it stays valid across restarts.
const peerPort = (file: string): Promise<number> =>
  Bun.file(file)
    .text()
    .then((t) => Number.parseInt(t, 10))
    .then((n) => (Number.isInteger(n) && n > 1024 && n < 65536 ? n : Promise.reject(new Error("no saved port"))))
    .catch(async () => {
      const n = 49152 + Math.floor(Math.random() * (65535 - 49152));
      // One not kept is another port next time, no reason to be without an engine now.
      await replaceFile(file, `${n}\n`).catch((e: unknown) => log.failure(failure(SCOPE)(e)));
      return n;
    });

export const engine = (
  cfg: BuiltinCfg,
  stateDir: string,
  { graceMs = 5_000, attemptMs = 5 * 60_000 }: Timings = {},
): RA<Engine> =>
  attemptAsync(SCOPE, mkdir(cfg.download_dir, { recursive: true }))
    .andThen(() =>
      attemptAsync(SCOPE, cfg.listen_port ? Promise.resolve(cfg.listen_port) : peerPort(join(stateDir, "peer-port"))),
    )
    .andThen((listenPort) =>
      attemptAsync(SCOPE, import("@skoop/rqbit")).andThen(({ RqbitSession }) =>
        attemptAsync(
          SCOPE,
          RqbitSession.create(cfg.download_dir, {
            listenPort,
            enableUpnp: !underTest(),
            fastresume: true,
            disableDht: underTest(),
            disableDhtPersistence: underTest(),
            dhtConfigFilename: join(stateDir, "dht.json"),
            trackers: cfg.trackers,
          }),
        ),
      ),
    )
    .map((session) => {
      if (cfg.download_kbs || cfg.upload_kbs)
        session.updateLimits(cfg.download_kbs && cfg.download_kbs * 1000, cfg.upload_kbs && cfg.upload_kbs * 1000);
      const entries = new Map<string, Entry>();

      const toTorrent = (key: string, e: Entry, s: TorrentStats, files: Torrent["files"]): Torrent => {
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
          paused: e.paused,
          downloadDir: e.dir ?? cfg.download_dir,
          files,
        };
      };

      const queued = (key: string, e: Entry): Torrent => ({
        clientId: key,
        name: e.release.title,
        hash: key,
        progress: 0,
        sizeBytes: e.release.sizeBytes,
        ratio: 0,
        downloaded: false,
        seeded: false,
        downloadDir: e.dir ?? cfg.download_dir,
        files: [],
        queued: true,
      });

      const one = (key: string, e: Entry): RA<Torrent | undefined> => {
        const id = e.id;
        return id === undefined
          ? okAsync(queued(key, e))
          : attemptAsync(SCOPE, Promise.all([session.getTorrentStats(id), session.getTorrentDetails(id)])).map(
              ([s, d]) => (s && d ? toTorrent(key, e, s, filesOf(s.name, d.files)) : undefined),
            );
      };

      const looks = new Map<string, PeerLook>();
      const swarm = (key: string): RA<Swarm> => {
        const e = entries.get(key);
        if (!e) return errAsync(fail(SCOPE, `torrent ${key} is not in the client`));
        // rqbit says nothing of a torrent until its metadata is in.
        if (e.id === undefined)
          return okAsync({ peers: [], trackers: trackersOf(e.release.magnet).map((url) => ({ url })) });
        return attemptAsync(SCOPE, session.getTorrentDetails(e.id)).andThen((d) => {
          if (!d) return err(fail(SCOPE, `torrent ${key} is not in the client`));
          const look = peerLook(looks.get(key), performance.now(), d.peers);
          looks.set(key, look);
          return ok({
            peers: d.peers.map((p) => ({
              addr: p.addr,
              downloadedBytes: p.fetchedBytes,
              rateDown: look.rates.get(p.addr),
            })),
            trackers: d.trackers.map((url) => ({ url })),
          });
        });
      };

      // The metainfo indexes of `paths`, which the torrent's `files` name.
      const indexesOf = (key: string, id: number, paths: string[]): RA<number[]> =>
        attemptAsync(SCOPE, Promise.all([session.getTorrentStats(id), session.getTorrentDetails(id)])).andThen(
          ([s, d]) => {
            const files = d?.files ?? [];
            const byPath = new Map(files.map((f) => [pathOf(s?.name ?? "", files, f.path), f.index]));
            const missing = paths.filter((p) => !byPath.has(p));
            return missing.length > 0
              ? err(fail(SCOPE, `torrent ${key} has no file ${missing.join(", ")}`))
              : ok(paths.map((p) => byPath.get(p) ?? -1));
          },
        );

      const open: Engine["open"] = (key, path, opts) => {
        const id = entries.get(key)?.id;
        if (id === undefined) return errAsync(fail(SCOPE, `torrent ${key} is not in the client`));
        return indexesOf(key, id, [path])
          .andThen(([index = -1]) => attemptAsync(SCOPE, session.openFile(id, index, opts)))
          .map((file) => ({
            size: file.length,
            read: (offset, length) => attemptAsync(SCOPE, file.read(offset, length)),
            close: () => file.close(),
          }));
      };

      const live = <T>(key: string, f: (id: number) => T | Promise<T>): RA<T> => {
        const id = entries.get(key)?.id;
        return id === undefined
          ? errAsync(fail(SCOPE, `torrent ${key} is not in the client`))
          : attemptAsync(
              SCOPE,
              Promise.resolve().then(() => f(id)),
            );
      };

      const list = (): RA<Torrent[]> => settle([...entries].map(([key, e]) => one(key, e))).map(present);

      const stop = () => session.stop();

      const settled = (key: string, id: number | undefined) => {
        const e = entries.get(key);
        if (e && e.id === undefined) entries.set(key, { ...e, id, adding: false });
        // Abandoned while its metadata was on the way.
        else if (!e && id !== undefined) void session.deleteTorrent(id, false).catch(() => undefined);
      };

      // rqbit's addTorrent resolves only once a magnet's metadata is in, which
      // can take minutes or, with a wedged session, never happen. The call runs
      // on in the background; an attempt that outlives `attemptMs` is given up
      // on, so the next `restore` makes another.
      // overwrite is rqbit's "may reuse files already on disk", which a
      // re-add after restart and a hardlinked import both rely on.
      const start = (
        key: string,
        source: () => Promise<string | Buffer>,
        release: Release,
        { seedRatio, dir }: AddOpts,
      ): Promise<number> => {
        entries.set(key, { id: undefined, seedRatio, release, dir, adding: true });
        const attempt = (dir === undefined ? Promise.resolve(undefined) : mkdir(dir, { recursive: true }))
          .then(source)
          .then(async (from) => {
            const keeping = () =>
              from === release.magnet || !entries.has(key)
                ? undefined
                : keep(key, from)
                    // Removed while it was being written.
                    .then(() => (entries.has(key) ? undefined : forget(key)))
                    .catch((e: unknown) => log.failure(failure(SCOPE)(e)));
            // A magnet's metadata may take longer than the daemon runs.
            if (typeof from === "string") await keeping();
            const how = { overwrite: true, initialPeers: peersOf(from), baseFolder: dir };
            const id = await (typeof from === "string"
              ? session.addTorrent(from, how)
              : session.addTorrentBuffer(from, how));
            // Only one that rqbit took: nothing else would delete the file.
            if (typeof from !== "string") await keeping();
            return id;
          });
        const timer = setTimeout(() => {
          settled(key, undefined);
          log.warn("builtin: no metadata yet; the next pass adds it again", { torrent: key, ms: attemptMs });
        }, attemptMs);
        void attempt.then(
          (id) => settled(key, id),
          (cause) => {
            settled(key, undefined);
            log.failure(fail(SCOPE, `adding ${release.title}`, cause));
          },
        );
        void attempt.catch(() => undefined).finally(() => clearTimeout(timer));
        return attempt;
      };

      // What a link led to is kept: it may have expired, or be good for one download, when a restart
      // needs it again. A magnet as its text.
      const keptAt = (hex: string) => join(stateDir, "torrents", `${hex}.torrent`);
      const keep = async (key: string, source: string | Buffer) => {
        const hex = hexOf(key);
        if (hex === undefined) return;
        // A private site's names the user's passkey.
        await replaceFile(keptAt(hex), source, 0o600);
      };
      const kept = async (hex: string): Promise<string | Buffer | undefined> => {
        const file = Bun.file(keptAt(hex));
        if (!(await file.exists())) return undefined;
        const bytes = Buffer.from(await file.arrayBuffer());
        return bytes.subarray(0, 7).equals(Buffer.from("magnet:"))
          ? bytes.toString()
          : infoHashOf(bytes) === hex
            ? bytes
            : undefined;
      };
      const forget = async (key: string) => {
        const hex = hexOf(key);
        if (hex !== undefined) await patient(() => rm(keptAt(hex), { force: true })).catch(() => undefined);
      };
      const known = async (key: string, url: string): Promise<string | Buffer> => {
        const hex = hexOf(key);
        const held = hex && (await kept(hex).catch(() => undefined));
        return (
          held ||
          fetchTorrent(SCOPE, url).match(
            (f) =>
              hex === undefined || hexOf(f.infoHash) === hex
                ? f.source
                : Promise.reject(new Error(`the .torrent link leads to another torrent than ${hex}`)),
            (f) => Promise.reject(new Error(f.message)),
          )
        );
      };

      const add: Engine["add"] = (release, opts) => {
        const key = keyOf(release);
        const { magnet, url } = release;
        if (magnet && key) return addAs(key, () => Promise.resolve(magnet), release, opts);
        if (!url)
          return errAsync(
            fail(SCOPE, magnet ? `no info hash for ${release.title}` : "release has neither magnet nor url"),
          );
        return key
          ? addAs(key, () => known(key, url), release, opts)
          : fetchTorrent(SCOPE, url).andThen(({ source, infoHash }) =>
              addAs(infoHash, () => Promise.resolve(source), { ...release, infoHash }, opts),
            );
      };
      const addAs = (
        key: string,
        source: () => Promise<string | Buffer>,
        release: Release,
        opts: AddOpts,
      ): RA<string> => {
        const e = entries.get(key);
        if (e?.id !== undefined || e?.adding) return okAsync(key);
        const attempt = start(key, source, release, opts);
        return attemptAsync(SCOPE, Promise.race([attempt, Bun.sleep(graceMs)]))
          .map(() => key)
          .orTee(() => {
            if (entries.get(key)?.id === undefined) entries.delete(key);
          });
      };

      return {
        add,
        restore: (release, opts) =>
          add(release, opts).orTee(() => {
            const key = keyOf(release);
            if (key && !entries.has(key))
              entries.set(key, { id: undefined, seedRatio: opts.seedRatio, release, dir: opts.dir });
          }),
        list,
        swarm,
        open,
        reannounce: (key, opts) => live(key, (id) => session.reannounce(id, opts?.automatic)),
        addPeer: (key, addr) => live(key, (id) => session.addPeer(id, addr)),
        remove: (key, deleteData) => {
          const e = entries.get(key);
          if (!e) return okAsync(undefined);
          const gone = () => {
            entries.delete(key);
            looks.delete(key);
          };
          return (
            e.id === undefined
              ? okAsync(gone())
              : attemptAsync(SCOPE, session.deleteTorrent(e.id, deleteData)).map(gone)
          ).andThen(() => fromSafe(forget(key)));
        },
        pause: (key, paused) => {
          const e = entries.get(key);
          if (e?.id === undefined) return errAsync(fail(SCOPE, `torrent ${key} is not in the client`));
          const id = e.id;
          return attemptAsync(SCOPE, paused ? session.pauseTorrent(id) : session.startTorrent(id)).map(() => {
            entries.set(key, { ...e, paused });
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
  swarm: eng.swarm,
  open: eng.open,
  reannounce: eng.reannounce,
  addPeer: eng.addPeer,
  remove: eng.remove,
  pause: eng.pause,
  hook: () => hook,
  downloadDir: () => okAsync(cfg.download_dir),
  test: () => toCheck(SCOPE, fromSafe(eng.test()), (d) => d),
});

export const ClientAdd = v.object({ release: Release, seedRatio: v.number(), dir: v.optional(v.string()) });

// Every other process's half: the CLI reaches the engine through the daemon.
export const builtinRemote = (daemon: { listen: string; url: string; secret: string }, cfg: BuiltinCfg): Downloader => {
  const base = "/api/client/torrents";
  const unreachable = `daemon at ${daemon.listen} not reachable; the builtin client runs inside it (skoop daemon, or skoop daemon install)`;
  const { call } = daemonClient(SCOPE, daemon.url, daemon.secret, unreachable);
  return {
    name: SCOPE,
    add: (release, opts) =>
      call(base, v.object({ clientId: v.string() }), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ release, ...opts }),
      }).map((r) => r.clientId),
    list: () => call(base, v.array(Torrent)),
    remove: (key, deleteData) =>
      call(`${base}/${encodeURIComponent(key)}${deleteData ? "" : "?keepFiles"}`, v.unknown(), {
        method: "DELETE",
      }).map(() => undefined),
    hook: () => hook,
    downloadDir: () => okAsync(cfg.download_dir),
    test: () =>
      toCheck(
        SCOPE,
        attemptAsync(
          SCOPE,
          fetch(`http://${daemon.listen}/health`, {
            headers: { "User-Agent": `skoop/0.1 (${SCOPE})` },
            signal: AbortSignal.timeout(3_000),
          }),
        )
          .mapErr(() => fail(SCOPE, unreachable))
          .andThen((res) => (res.ok ? ok(undefined) : err(fail(SCOPE, `daemon: HTTP ${res.status}`)))),
        () => `via daemon at ${daemon.listen} · downloads to ${cfg.download_dir}`,
      ),
  };
};
