import { access, constants, mkdir, readdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { flush, flushDir, patient, replaceFile } from "../../files";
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
import { type Moved, moveOne, readMoved, resume } from "./moved";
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

const filesOf = (name: string, files: RqbitFile[], moved: Moved | undefined): Torrent["files"] =>
  files.map((f) => {
    const movedTo = moved?.files.find((m) => m.index === f.index)?.to;
    return {
      path: pathOf(name, files, f.path),
      bytes: f.length,
      // Whole when it went, whatever became of it in the library.
      doneBytes: movedTo === undefined ? f.doneBytes : f.length,
      movedTo,
    };
  });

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
  moveFile(key: string, src: string, dst: string): RA<void>;
  renamed(moves: { src: string; dst: string }[]): RA<void>;
  remove(key: string, deleteData: boolean): RA<void>;
  pause(key: string, paused: boolean): RA<void>;
  test(): Promise<string>;
  // Polls for downloaded/seeded edges, and "file" when one more of a torrent is whole
  // while the rest still comes. The first poll only takes a baseline:
  // whatever was already finished at startup is the reconcile pass's job.
  watch(onEvent: (key: string, event: HookEvent | "file") => void, everyMs?: number): () => void;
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
  moved?: Moved;
  // Its drive is not connected.
  gone?: boolean;
  // The device its folder was on when it started.
  dev?: number;
  // What it was when last seen going.
  last?: Torrent;
  retry?: { tries: number; at: number };
};
// A full check of its files comes with each retry.
const RETRY_FORGET_MS = 2 * 3_600_000;

// A folder on a drive, in one that is there: made with that one, it would be on the
// disk under an unplugged drive. With a file in it, as an empty folder is what such
// a drive leaves; and on the disk, for one that is pulled out soon after.
const MARK = ".skoop-drive";
const makeOne = async (dir: string): Promise<void> => {
  await mkdir(dir).catch((e: unknown) =>
    e instanceof Error && "code" in e && e.code === "EEXIST" ? undefined : Promise.reject(e),
  );
  const mark = join(dir, MARK);
  if (await Bun.file(mark).exists()) return;
  await Bun.write(mark, "Skoop downloads here, and knows by this file that the drive is connected.\n");
  await flush(mark);
  await flushDir(dir);
  await flushDir(dirname(dir));
};
const isEmpty = (dir: string): Promise<boolean> =>
  readdir(dir).then(
    (names) => names.length === 0,
    () => true,
  );

const deviceOf = (dir: string): Promise<number | undefined> =>
  stat(dir).then(
    (s) => s.dev,
    () => undefined,
  );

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

      const dirOf = (e: Entry) => e.dir ?? cfg.download_dir;
      // In a library folder's own hidden one, on its drive.
      const isElsewhere = (dir: string | undefined): dir is string => dir !== undefined && dir !== cfg.download_dir;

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
          downloadDir: dirOf(e),
          files,
          ...(e.moved && wholeOf(files, s.uploadedBytes, e.seedRatio, s.finished)),
        };
      };
      // rqbit counts only the files it was told to fetch, and a moved one is not among them.
      const wholeOf = (files: Torrent["files"], uploaded: number, seedRatio: number, finished: boolean) => {
        const size = files.reduce((n, f) => n + f.bytes, 0);
        const ratio = size > 0 ? uploaded / size : 0;
        return {
          progress: size > 0 ? files.reduce((n, f) => n + f.doneBytes, 0) / size : 0,
          sizeBytes: size,
          ratio,
          seeded: finished && ratio >= seedRatio,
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
        downloadDir: dirOf(e),
        files: [],
        queued: true,
      });

      const one = (key: string, e: Entry): RA<Torrent | undefined> =>
        fromSafe(driveOf(e)).andThen((drive) => {
          const id = e.id;
          if (drive === "gone") {
            if (!e.adding) void fromSafe(letGo(key, true));
            return okAsync({ ...(e.last ?? queued(key, e)), rateDown: 0, queued: undefined, driveGone: true });
          }
          if (e.gone || (id !== undefined && drive === "changed")) void fromSafe(startAgain(key));
          if (id === undefined) return okAsync(queued(key, e));
          return attemptAsync(SCOPE, Promise.all([session.getTorrentStats(id), session.getTorrentDetails(id)])).map(
            ([s, d]) => {
              if (!s || !d) return undefined;
              if (s.error !== undefined) {
                void fromSafe(tryAgain(key, s.error));
                return { ...(e.last ?? queued(key, e)), rateDown: 0 };
              }
              const t = toTorrent(key, e, s, filesOf(s.name, d.files, e.moved));
              // While it checks its files it says it has none of them.
              if (t.files.some((f) => f.doneBytes > 0)) update(key, id, { last: t });
              return t;
            },
          );
        });

      const update = (key: string, id: number | undefined, change: Partial<Entry>) => {
        const e = entries.get(key);
        if (e && e.id === id) entries.set(key, { ...e, ...change });
      };

      // Another device than the one it started on is another drive, or the same one
      // plugged in again, for which the open files are lost. An empty folder is what
      // an unplugged drive was mounted on.
      const driveOf = async (e: Entry): Promise<"here" | "gone" | "changed"> => {
        const dir = dirOf(e);
        const dev = await deviceOf(dir);
        // One elsewhere that is missing was deleted, where its library folder holds anything.
        if (dev === undefined && isElsewhere(dir)) return (await isEmpty(dirname(dir))) ? "gone" : "here";
        if (dev === undefined) return e.id !== undefined || e.gone ? "gone" : "here";
        if (e.dev === undefined || e.dev === dev) return "here";
        return (await isEmpty(dir)) ? "gone" : "changed";
      };

      // Out of rqbit, which closes its files, and still in the list.
      const letGo = async (key: string, gone: boolean) => {
        const e = entries.get(key);
        if (!e || e.adding || (gone && e.gone)) return;
        if (gone)
          log.warn("builtin: the drive of a download is not connected; it waits", { torrent: key, dir: dirOf(e) });
        entries.set(key, { ...e, id: undefined, gone });
        if (e.id !== undefined) await session.deleteTorrent(e.id, false).catch(() => undefined);
      };
      const startAgain = async (key: string) => {
        await letGo(key, false);
        const e = entries.get(key);
        if (!e || e.adding || e.id !== undefined) return;
        log.info("builtin: a download goes on", { torrent: key, dir: dirOf(e) });
        await restore(e.release, { seedRatio: e.seedRatio, dir: e.dir }).mapErr(log.failure);
      };
      // rqbit stops a torrent whose disk fails or is full.
      const tryAgain = async (key: string, why: string) => {
        const e = entries.get(key);
        const now = Date.now();
        const { tries, at } = e?.retry && now - e.retry.at < RETRY_FORGET_MS ? e.retry : { tries: 0, at: 0 };
        if (!e || e.adding || now < at) return;
        entries.set(key, { ...e, retry: { tries: tries + 1, at: now + Math.min(30_000 * 2 ** tries, 3_600_000) } });
        log.warn("builtin: a download stopped; it is tried again", { torrent: key, err: why });
        // What a failing drive is often left as.
        const usable = await access(dirOf(e), constants.W_OK).then(
          () => true,
          () => false,
        );
        if (usable) await startAgain(key);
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
        was?: Awaited<ReturnType<typeof resume>>,
      ): Promise<number> => {
        const { paused, last, retry } = entries.get(key) ?? {};
        entries.set(key, {
          id: undefined,
          seedRatio,
          release,
          dir,
          adding: true,
          moved: was?.moved,
          paused,
          last,
          retry,
        });
        const attempt = (
          dir === undefined
            ? Promise.resolve(undefined)
            : isElsewhere(dir)
              ? makeOne(dir)
              : mkdir(dir, { recursive: true })
        )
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
            const dev = await deviceOf(dir ?? cfg.download_dir);
            const waiting = entries.get(key);
            if (waiting?.adding) entries.set(key, { ...waiting, dev });
            const how = {
              overwrite: true,
              paused,
              initialPeers: peersOf(from),
              baseFolder: dir,
              safeNames: process.platform === "win32" || isElsewhere(dir),
              ...(was && { moved: was.at, onlyFiles: was.wanted }),
            };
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
      const movedAt = (hex: string) => join(stateDir, "torrents", `${hex}.moved.json`);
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
        if (hex === undefined) return;
        await patient(() => rm(keptAt(hex), { force: true })).catch(() => undefined);
        await patient(() => rm(movedAt(hex), { force: true })).catch(() => undefined);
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

      const add = (release: Release, opts: AddOpts, was?: Awaited<ReturnType<typeof resume>>): RA<string> => {
        const key = keyOf(release);
        const { magnet, url } = release;
        if (magnet && key) return addAs(key, () => Promise.resolve(magnet), release, opts, was);
        if (!url)
          return errAsync(
            fail(SCOPE, magnet ? `no info hash for ${release.title}` : "release has neither magnet nor url"),
          );
        return key
          ? addAs(key, () => known(key, url), release, opts, was)
          : fetchTorrent(SCOPE, url).andThen(({ source, infoHash }) =>
              addAs(infoHash, () => Promise.resolve(source), { ...release, infoHash }, opts),
            );
      };
      const addAs = (
        key: string,
        source: () => Promise<string | Buffer>,
        release: Release,
        opts: AddOpts,
        was?: Awaited<ReturnType<typeof resume>>,
      ): RA<string> => {
        const e = entries.get(key);
        if (e?.id !== undefined || e?.adding) return okAsync(key);
        const attempt = start(key, source, release, opts, was);
        return attemptAsync(SCOPE, Promise.race([attempt, Bun.sleep(graceMs)]))
          .map(() => key)
          .orTee(() => {
            if (entries.get(key)?.id === undefined) entries.delete(key);
          });
      };

      const restore: Engine["restore"] = (release, opts) => {
        const key = keyOf(release);
        const e = key === undefined ? undefined : entries.get(key);
        if (key === undefined || e?.id !== undefined || e?.adding) return add(release, opts);
        const wait = (gone: boolean) =>
          entries.set(key, { ...e, id: undefined, seedRatio: opts.seedRatio, release, dir: opts.dir, gone });
        const waiting = e ?? { id: undefined, seedRatio: opts.seedRatio, release, dir: opts.dir };
        return fromSafe(driveOf(waiting)).andThen((drive) => {
          // Removed in the meantime.
          if (e && !entries.has(key)) return okAsync(key);
          if (drive === "gone") {
            if (!e?.gone) log.warn("builtin: the drive of a download is not connected; it waits", { torrent: key });
            wait(true);
            return okAsync(key);
          }
          const hex = hexOf(key);
          return fromSafe(hex === undefined ? Promise.resolve(undefined) : readMoved(movedAt(hex)))
            .andThen((moved) => fromSafe(moved ? resume(moved) : Promise.resolve(undefined)))
            .andThen((was) =>
              was && hex !== undefined
                ? attemptAsync(SCOPE, replaceFile(movedAt(hex), JSON.stringify(was.moved))).map(() => was)
                : okAsync(was),
            )
            .andThen((was) => {
              if (e && !entries.has(key)) return okAsync(key);
              // All of it is gone from the library: nothing is left to share.
              if (was && was.at.length === 0 && was.wanted.length === 0)
                return fromSafe(forget(key)).map(() => {
                  entries.delete(key);
                  return key;
                });
              return add(release, opts, was).orTee(() => {
                if (!entries.has(key)) wait(false);
              });
            });
        });
      };

      const moveFile: Engine["moveFile"] = (key, src, dst) =>
        live(key, async (id) => {
          const e = entries.get(key);
          const hex = hexOf(key);
          const [s, d] = await Promise.all([session.getTorrentStats(id), session.getTorrentDetails(id)]);
          const files = d?.files ?? [];
          const at = (f: RqbitFile) => join(e?.dir ?? cfg.download_dir, pathOf(s?.name ?? "", files, f.path));
          const file = files.find((f) => at(f) === src);
          if (!e || !file || hex === undefined) return Promise.reject(new Error(`torrent ${key} has no file ${src}`));
          const count = Math.max(...files.map((f) => f.index)) + 1;
          const move = { index: file.index, bytes: file.length, from: src, to: dst };
          const moved = await moveOne(movedAt(hex), e.moved, count, move);
          session.setMoved(id, file.index, dst);
          const now = entries.get(key);
          if (now) entries.set(key, { ...now, moved });
          return undefined;
        });

      const renamed: Engine["renamed"] = (moves) => {
        const now = new Map(moves.map((m) => [m.src, m.dst]));
        const hits = [...entries].filter(([, e]) => e.moved?.files.some((f) => now.has(f.to)));
        const follow = async ([key, e]: [string, Entry]) => {
          const hex = hexOf(key);
          if (!e.moved || hex === undefined) return;
          const moved = { ...e.moved, files: e.moved.files.map((f) => ({ ...f, to: now.get(f.to) ?? f.to })) };
          await replaceFile(movedAt(hex), JSON.stringify(moved));
          entries.set(key, { ...(entries.get(key) ?? e), moved });
          if (e.id !== undefined) for (const f of moved.files) session.setMoved(e.id, f.index, f.to);
        };
        return attemptAsync(SCOPE, Promise.all(hits.map(follow))).map(() => undefined);
      };

      return {
        add: (release, opts) => add(release, opts),
        restore,
        moveFile,
        renamed,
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
          const seen = new Map<string, { downloaded: boolean; seeded: boolean; whole: number }>();
          const state = { primed: false };
          const tick = () =>
            void list().map((ts) => {
              for (const t of ts) {
                const prev = seen.get(t.clientId);
                const whole = t.files.filter((f) => f.bytes > 0 && f.doneBytes === f.bytes).length;
                if (state.primed && !t.downloaded && whole > (prev?.whole ?? 0)) onEvent(t.clientId, "file");
                if (state.primed && t.downloaded && !prev?.downloaded) onEvent(t.clientId, "downloaded");
                if (state.primed && t.seeded && !prev?.seeded) onEvent(t.clientId, "seeded");
                seen.set(t.clientId, { downloaded: t.downloaded, seeded: t.seeded, whole });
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
  moveFile: eng.moveFile,
  renamed: eng.renamed,
  remove: eng.remove,
  pause: eng.pause,
  hook: () => hook,
  downloadDir: () => okAsync(cfg.download_dir),
  test: () => toCheck(SCOPE, fromSafe(eng.test()), (d) => d),
});

export const ClientAdd = v.object({ release: Release, seedRatio: v.number(), dir: v.optional(v.string()) });

export const ClientRenamed = v.object({ moves: v.array(v.object({ src: v.string(), dst: v.string() })) });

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
    renamed: (moves) =>
      call(base, v.unknown(), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ moves }),
      }).map(() => undefined),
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
