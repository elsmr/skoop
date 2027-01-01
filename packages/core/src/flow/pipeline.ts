import { mkdir, readdir, rm, rmdir } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import type { Adapters, Images } from "../adapters";
import { type Config, paths as home } from "../config";
import {
  type Db,
  dueEnrichments,
  dueFollows,
  emit,
  listEvents,
  getItem,
  getDownload,
  insertDownload,
  listEnrichments,
  listDownloads,
  listFollows,
  markProgress,
  type NewEnrichment,
  type NewRun,
  requireDownload,
  transition,
  updateFollow,
  upsertFollow,
  upsertItem,
} from "../db";
import {
  DEFAULT_PROFILE,
  invalid,
  type Downloader,
  type Episode,
  type HookEvent,
  type ImdbId,
  type Keyframes,
  type MediaItem,
  type Torrent,
  type TorrentFile,
  type TorrentReader,
  type Enrichment,
  type Follow,
  type Download,
  type Skipped,
  type Scored,
} from "@skoop/contract";
import type { Want } from "../plan/wants";
import { patient, replaceFile } from "../files";
import { log } from "../log";
import { annotate, inSpan } from "../telemetry";
import { downloadDirFor, freeAt, gb, pickRoot, rootFacts } from "../plan/disk";
import {
  allRoots,
  filesOf,
  foldersOf,
  isWithin,
  type MediaFile,
  owned,
  rootOf,
  rootsOf,
  type Roots,
  seasonKey,
  type Sidecar,
  wantKey,
} from "../plan/library";
import { effectiveLibrary } from "./library";
import { playbackView } from "./playback";
import { effectiveQuality, qualityView } from "./quality";
import { activeDownloaders } from "./clients";
import { derived, derivedOf } from "../plan/trickplay";
import { writeKeyframes } from "../plan/keyframes";
import {
  askedBy,
  backfillRows,
  type EnrichHooks,
  enqueue,
  enrichmentsFor,
  type Queued,
  runAll,
  runLabel,
  targetOf,
} from "./enrich";
import type { InFlight } from "./runs";
import { type FollowDeps, type FollowResult, previewFollow, runFollows } from "./follow";
import { parseScope, releasableAt, type Scope, scopeText, skipSeason } from "../plan/scope";
import {
  type Applied,
  applyPlan,
  episodeKeyOf,
  exists,
  type Plan,
  planImport,
  type Strategy,
  videosOf,
} from "../plan/import";
import { type ApplyProgress, apply, type Outcome, placed, type Proposal } from "../plan/organize";
import { cached, metadataService } from "./metadata";
import { templatesFrom } from "../vocabulary/naming";
import { extOf, isSubtitle, isVideo, subtitleSuffix } from "../vocabulary/parse";
import { tagOf } from "../plan/subtitles";
import { listUsers } from "../db/auth";
import { BUILTIN, type Profile, resolveProfile } from "../vocabulary/quality";
import { findReleases, streamFirst, type Found } from "../plan/search";
import { activeIndexers } from "./indexers";
import { planWants, streamWants, wantMinutes } from "../plan/wants";
import {
  attemptAsync,
  coalesce,
  err,
  errAsync,
  fail,
  lift,
  ok,
  okAsync,
  type R,
  type RA,
  Result,
  ResultAsync,
  serialize,
  settle,
  traverse,
} from "@skoop/std/result";

export type Pipeline = ReturnType<typeof pipeline>;

export type Facts = {
  episodes: Episode[];
  have: Set<string>;
  active: (string | null)[];
};

// What `POST /api/downloads` asks for: which seasons or episode of a title,
// and the options every grab gets.
export type Request = Omit<GrabOptions, "replace" | "skip"> & {
  seasons?: number[];
  episode?: number;
  replace?: boolean;
};
export type Requested = { downloads: Download[]; skipped: { want: string; reason: string }[]; notes: string[] };

export type GrabOptions = {
  quality?: string;
  client?: string;
  // To be played while it downloads: goes to a client that can read a file
  // before it completes, whichever client takes the other downloads.
  stream?: boolean;
  replace?: boolean;
  release?: string;
  // The release being swapped away from: never the pick, though still downloading.
  skip?: string;
  // A named `release` is added even when it leaves less than disk.min_free_gb free.
  force?: boolean;
  by: Record<string, unknown>;
};

// `code` says why nothing was added when the caller acts on it: no indexer
// answered (nothing is known to be left), none of the answers was acceptable,
// or no acceptable one fits on disk. `note` is what the pick passed over.
export type Grabbed =
  | { download: Download; note?: string }
  | { reason: string; code?: "indexers_down" | "none_acceptable" | "no_space" };

// A title's video still downloading, under the key import will give it.
// `id` names its bytes for caches; `open` reads them as they land, or those
// of another file of its torrent by `path`. `sidecars` are its subtitles
// staged so far; `stageSubtitles` copies the torrent's own there and asks the
// providers for what is still missing, ffprobe opening `input`; every file
// is read through `open`. `reannounce` asks the client for more peers.
export type InflightFile = TorrentFile & {
  key: string;
  id: string;
  sidecars: Sidecar[];
  open(path?: string, opts?: { background?: boolean }): RA<TorrentReader>;
  reannounce(): RA<void>;
  stageSubtitles(input: string, open: (path?: string) => RA<TorrentReader>): RA<void>;
};
// One id whichever separator built `path`: a client's file list and import's
// relative() disagree on Windows.
const inflightId = (download: Download, path: string) =>
  `${download.client}:${download.clientId}:${path.split(sep).join("/")}`;

export type DownloadView = {
  download: Download;
  item?: MediaItem;
  torrent?: Torrent;
  subs: Enrichment[];
  stream: boolean;
};

// What `skoop library enrich` and POST /api/enrich ask for: a download's rows, every
// tagged video under library directories (a title's folders), or everything
// pending; `only` narrows to some enrichers, `force` re-queues rows already settled.
export type EnrichRequest = { dirs?: string[]; downloadId?: number; only?: string[]; force?: boolean };
export type EnrichPlan = { run: NewRun; rows: (NewEnrichment | Enrichment)[]; skipped: Skipped[] };

// One download's spans are traces of their own (a search, a hook, a pass, days
// apart); these are what finds them all again.
const downloadAttributes = (download: Download) => ({
  "skoop.download": download.id,
  "skoop.imdb": download.imdbId,
  "skoop.key": download.episodeKey ?? "movie",
  "skoop.torrent": download.clientId,
});
// How a release is named when pinned: its info hash, else its title.
export const releaseKey = (r: Download["release"]) => r.infoHash?.toLowerCase() ?? r.title;

const torrentFor = (d: Downloader, download: Download): RA<Torrent> =>
  d.list().andThen((ts) => {
    const t = ts.find((x) => x.clientId === download.clientId);
    return t ? ok(t) : err(fail(d.name, `torrent ${download.clientId} not found for download ${download.id}`));
  });

const EPISODES_KEPT_MS = 60_000;
// A torrent's subtitle is read whole, ahead of its video; past this (VobSub
// runs to tens of MB) it would hold the video up.
const TORRENT_SUBTITLE_MAX_BYTES = 2 * 1024 * 1024;
// However often a download's streams ask: trackers penalise announcing often.
const REANNOUNCE_MIN_MS = 5 * 60_000;

const stem = (f: string) => basename(f).replace(/\.[^.]+$/, "");

export const pipeline = (config: Config, adapters: Adapters, db: Db, images?: Images, staging = home.staging) => {
  const uncached = cached(db, metadataService(adapters), images);
  // Not persisted (episode lists grow). One request asks for the same list
  // once to plan seasons and once more per season to score; a minute covers
  // that, and a daemon that runs for weeks still sees episodes listed since.
  const episodeLists = new Map<ImdbId, { at: number; list: RA<Episode[]> }>();
  const meta = {
    ...uncached,
    episodes: (imdbId: ImdbId): RA<Episode[]> => {
      const hit = episodeLists.get(imdbId);
      if (hit && Date.now() - hit.at < EPISODES_KEPT_MS) return hit.list;
      const list = uncached.episodes(imdbId).orTee(() => episodeLists.delete(imdbId));
      episodeLists.set(imdbId, { at: Date.now(), list });
      return list;
    },
  };
  // Getters, so a root moved from the web app applies to the next import
  // or scan; consumers keep reading `lib.movies` as a plain field.
  const lib: Roots = {
    get movies() {
      return effectiveLibrary(config, db).unwrapOr(config.library).movies;
    },
    get series() {
      return effectiveLibrary(config, db).unwrapOr(config.library).series;
    },
  };
  const templates = () => templatesFrom(config.naming);

  // `flag` is --quality; a title pinned in [titles] wins over it.
  const profileFor = (w: Want, flag?: string): R<{ name: string; profile: Profile }> =>
    effectiveQuality(config, db).andThen(({ quality, profiles }) => {
      const kind = w.item.kind === "movie" ? "movie" : "episode";
      const picked = resolveProfile(quality, profiles, kind, {
        title: config.titles[w.item.imdbId]?.quality,
        flag,
      });
      return picked.profile
        ? ok({ name: picked.name, profile: picked.profile })
        : err(
            fail(
              "quality",
              `unknown profile '${picked.name}' (builtin: ${Object.keys(BUILTIN).join(", ")}; yours: ${Object.keys(profiles).join(", ") || "none"})`,
            ),
          );
    });

  const downloaders = () => activeDownloaders(config, db, adapters.downloaders);
  const downloader = (name?: string): RA<Downloader> =>
    lift(downloaders()).andThen((all) => {
      const d = name ? all.find((x) => x.name === name) : all[0];
      return d
        ? okAsync(d)
        : errAsync(
            fail("client", name ? `no client '${name}' configured` : "no torrent client configured; run skoop init"),
          );
    });

  const minutes = (w: Want): RA<number> =>
    w.item.kind === "movie"
      ? okAsync(wantMinutes(w, []))
      : meta.episodes(w.item.imdbId).map((eps) => wantMinutes(w, eps));

  const sameWant = (w: Want) => (j: Download) => j.imdbId === w.item.imdbId && j.episodeKey === wantKey(w);

  // Releases behind failed or abandoned downloads for the same item are not tried
  // again; the next candidate gets its turn.
  const burned = (w: Want): R<Set<string>> =>
    listDownloads(db, ["failed"], w.item.imdbId).map(
      (downloads) => new Set(downloads.filter(sameWant(w)).map((j) => releaseKey(j.release))),
    );

  // Indexers come from config.toml and the web app's settings, read afresh
  // each time so a change there applies to the next search.
  const search = (w: Want, profileFlag?: string): RA<Found> =>
    inSpan("search", { attributes: { "skoop.imdb": w.item.imdbId, "skoop.want": wantKey(w) ?? "movie" } }, () =>
      lift(profileFor(w, profileFlag))
        .andThen(({ name, profile }) => minutes(w).map((mins) => ({ name, profile, mins })))
        .andThen(({ name, profile, mins }) =>
          lift(activeIndexers(config, db))
            .andThen((indexers) => findReleases({ indexers, want: w, profile, minutes: mins }))
            .map((found) => ({ found, name })),
        )
        .andThen(({ found, name }) =>
          burned(w).map((skip) => {
            const scored = found.scored.map((s) =>
              skip.has(releaseKey(s.release)) ? { ...s, score: -1, rejected: "failed before" } : s,
            );
            logRanking(w, name, scored);
            return { ...found, scored };
          }),
        ),
    );

  // The whole decision, at debug: what won, and why the rest lost.
  const logRanking = (w: Want, profile: string, scored: Scored[]) => {
    if (!log.enabled("debug")) return;
    const rejected = scored.filter((s) => s.rejected);
    log.debug("search.ranked", {
      want: `${w.item.title} ${wantKey(w) ?? w.item.year ?? ""}`.trim(),
      profile,
      candidates: scored.length,
      rejected: rejected.length,
      why: Object.entries(Object.groupBy(rejected, (s) => s.rejected ?? "")).map(([k, v]) => `${k}×${v?.length ?? 0}`),
    });
    for (const s of scored.filter((x) => !x.rejected).slice(0, 5))
      log.debug("search.candidate", { title: s.release.title, score: s.score, reasons: s.reasons });
  };

  const candidates = (w: Want, profileFlag?: string): RA<Scored[]> => search(w, profileFlag).map((f) => f.scored);

  // Why a search came back empty, for the person reading it.
  const emptyReason = ({ scored, outcomes }: Found): string => {
    if (!outcomes.length) return "no indexers configured";
    const failed = outcomes.filter((o) => o.error);
    if (failed.length === outcomes.length)
      return `all ${outcomes.length} indexers failed: ${failed.map((o) => `${o.indexer} (${o.error})`).join(", ")}`;
    const seen = outcomes.reduce((n, o) => n + o.releases, 0);
    if (!scored.length)
      return seen ? `${seen} releases from ${outcomes.length} indexers, none for this title` : "no releases";
    return `${scored.length} releases, none acceptable`;
  };

  const inFlightBytes = (): R<number> =>
    listDownloads(db, ["downloading"]).map((downloads) =>
      downloads.reduce((sum, j) => sum + (j.release.sizeBytes ?? 0), 0),
    );

  const keep = () => config.disk.min_free_gb * 1e9;
  const chosenFor = (kind: MediaItem["kind"]) =>
    kind === "movie" ? config.disk.save_movies_to : config.disk.save_series_to;
  // Where `d` downloads `bytes` of `w`: undefined for its own dir, else the
  // builtin engine's folder on the drive the import will hardlink into.
  const downloadTo = (d: Downloader, w: Want, bytes: number): RA<string | undefined> => {
    const on = d.name === "builtin" && config.clients.builtin.per_drive && strategy() === "hardlink";
    return d
      .downloadDir()
      .andThen((base) =>
        (on ? foldersOf(lib, w.item) : okAsync([]))
          .andThen((held) =>
            downloadDirFor(
              on,
              base,
              rootsOf(lib, w.item.kind),
              { held, chosen: chosenFor(w.item.kind) },
              bytes,
              keep(),
            ),
          )
          .map((dir) => (dir === base ? undefined : dir)),
      );
  };
  // Free bytes where the download goes once what is still downloading has
  // arrived. Undefined when the disk cannot say, and then everything fits:
  // there is no better information.
  const room = (d: Downloader, dir: string | undefined): RA<number | undefined> =>
    (dir === undefined ? d.downloadDir() : okAsync(dir))
      .andThen(freeAt)
      .andThen((free) => (free === undefined ? okAsync(undefined) : lift(inFlightBytes()).map((n) => free - n)));
  // `keep` also leaves room for the copy fallback when the library sits on
  // another filesystem. A release of unknown size counts as nothing, for want
  // of anything better.
  const fits = (free: number | undefined, s: Scored) =>
    free === undefined || free - (s.release.sizeBytes ?? 0) >= keep();

  // The best acceptable release that fits, the better ones passed over for
  // space, and where it goes (see `downloadTo`), decided for the best one.
  const diskGate = (
    d: Downloader,
    w: Want,
    scored: Scored[],
  ): RA<{ chosen: Scored; passed: Scored[]; dir?: string } | { reason: string }> => {
    const acceptable = scored.filter((s) => !s.rejected);
    return downloadTo(d, w, acceptable[0]?.release.sizeBytes ?? 0).andThen((dir) =>
      room(d, dir).map((free) => {
        const i = acceptable.findIndex((s) => fits(free, s));
        const chosen = i < 0 ? undefined : acceptable[i];
        return chosen
          ? { chosen, passed: acceptable.slice(0, i), dir }
          : { reason: `no release fits: ${gb(free ?? 0)} free, ${gb(keep())} kept free` };
      }),
    );
  };

  // A span per download: one `download` can add a season's worth, and each download's later
  // traces are found by the id this span carries.
  const add = (w: Want, chosen: Scored, clientName?: string, dir?: string): RA<Download> =>
    inSpan(
      "add download",
      { attributes: { "skoop.imdb": w.item.imdbId, "skoop.key": wantKey(w) ?? "movie", "skoop.title": w.item.title } },
      (span) =>
        addDownload(w, chosen, clientName, dir).andTee((download) => span.setAttributes(downloadAttributes(download))),
    );
  // Two grabs of one torrent at once both reach the client, which hands back
  // the torrent it already has; the second row then names the first download,
  // and the torrent stays with it.
  const addDownload = (w: Want, chosen: Scored, clientName?: string, dir?: string): RA<Download> =>
    downloader(clientName).andThen((d) =>
      ResultAsync.combine([
        d.add(chosen.release, { seedRatio: config.handoff.seed_ratio, dir }),
        // Stored even when it is the usual one, which may be another by the next start.
        d.name === "builtin" && dir === undefined ? d.downloadDir() : okAsync(dir),
      ]).andThen(([clientId, at]) =>
        upsertItem(db, w.item)
          .andThen(() =>
            insertDownload(db, {
              imdbId: w.item.imdbId,
              episodeKey: wantKey(w),
              release: chosen.release,
              client: d.name,
              clientId,
              downloadDir: at,
            }).orElse((f) => {
              const held = active()
                .unwrapOr([])
                .find((x) => x.client === d.name && x.clientId === clientId);
              return err(
                held ? invalid(`${chosen.release.title} is already download ${held.id}`, "already_downloading") : f,
              );
            }),
          )
          .andThen((download) =>
            emit(
              db,
              "download.added",
              {
                title: chosen.release.title,
                score: chosen.score,
                reasons: chosen.reasons,
              },
              download.id,
            ).map(() => download),
          ),
      ),
    );

  // Only in-flight downloads block a want; whether a finished one is still on
  // disk is the library's business (core/library.ts), not the download table's.
  const existing = (w: Want): R<Download | undefined> =>
    listDownloads(db, ["downloading", "imported"], w.item.imdbId).map((downloads) => downloads.find(sameWant(w)));

  const strategy = (): Strategy => config.handoff.strategy;

  const refreshPlayers = (paths: string[]) =>
    settle(
      adapters.players.map((p) => p.refresh(paths)),
      log.failure,
    ).map(() => undefined);

  // Whoever hosts the pipeline hears of each title whose files an import, an
  // organize or a deletion changed, or may have before it failed.
  const diskWatchers: ((imdbId: ImdbId) => void)[] = [];
  const watchDisk = (on: (imdbId: ImdbId) => void) => {
    diskWatchers.push(on);
  };
  const diskChanged = ({ imdbId }: { imdbId: ImdbId }) => diskWatchers.forEach((on) => on(imdbId));

  // A file moved within the library may be one a client shares from there.
  const tellClients = (applied: Applied[]): RA<unknown> => {
    const moves = applied
      .filter((a) => a.strategy === "move" || a.strategy === "replaced")
      .map(({ src, dst }) => ({ src, dst }));
    if (moves.length === 0) return okAsync(undefined);
    return lift(downloaders()).andThen((all) =>
      settle(
        all.flatMap((d) => (d.renamed ? [d.renamed(moves)] : [])),
        log.failure,
      ),
    );
  };

  // Players learn about the new locations; a player being down does not undo the moves.
  const organize = (how: Strategy, proposals: Proposal[], onProgress?: ApplyProgress): RA<Outcome[]> =>
    apply(how, proposals, onProgress)
      .andThrough((outcomes) => tellClients(outcomes.flatMap((o) => o.applied)))
      .andTee((outcomes) => outcomes.forEach((o) => o.proposal.item && diskChanged(o.proposal.item)))
      .andThrough((outcomes) => {
        const paths = outcomes.flatMap((o) => placed(o).map((a) => a.dst));
        return paths.length ? refreshPlayers(paths) : okAsync(undefined);
      })
      .andTee((outcomes) => {
        for (const o of outcomes)
          emit(db, "organize.applied", {
            entry: o.proposal.entry.path,
            moved: placed(o).length,
            swept: o.swept,
            failure: o.failure,
          });
      });

  // Whoever hosts the pipeline (the daemon) watches every run, including
  // the ones imports start on their own.
  const watchers: EnrichHooks[] = [];
  const fanout: EnrichHooks = {
    onStart: (e) => watchers.forEach((w) => w.onStart?.(e)),
    onRow: (e) => watchers.forEach((w) => w.onRow?.(e)),
    onProgress: (e, r) => watchers.forEach((w) => w.onProgress?.(e, r)),
  };
  const watchEnrich = (hooks: EnrichHooks) => {
    watchers.push(hooks);
  };

  // Rows stay `pending` in the db while they run, so an import, the reconcile
  // timer and an on-demand request can all pick up the same row; a second
  // run would race the first on one tmp dir (ffmpeg writing sheets into a
  // folder the other run wipes). Rows already claimed are skipped. `running`
  // is the subset an enricher is on right now, with its last reported ratio.
  const claimed = new Set<number>();
  const running = new Map<number, number | undefined>();

  // Enrichment never fails an import: a provider outage is logged and the
  // rows stay pending for the next reconcile pass.
  const enrich = (all: Enrichment[], hooks: EnrichHooks = {}): RA<Enrichment[]> => {
    const rows = all.filter((e) => !claimed.has(e.id));
    for (const e of rows) claimed.add(e.id);
    const release = () => rows.forEach((e) => (claimed.delete(e.id), running.delete(e.id)));
    return runAll(db, adapters.enrichers, config.enrich.deadline_days, rows, {
      onStart: (e) => (running.set(e.id, undefined), hooks.onStart?.(e), fanout.onStart?.(e)),
      onRow: (e) => (claimed.delete(e.id), running.delete(e.id), hooks.onRow?.(e), fanout.onRow?.(e)),
      onProgress: (e, r) => (running.set(e.id, r), hooks.onProgress?.(e, r), fanout.onProgress?.(e, r)),
    })
      .andThrough((done) => {
        const fresh = done.filter((e) => e.state === "done").map((e) => e.path);
        return fresh.length ? refreshPlayers(fresh) : okAsync(undefined);
      })
      .orElse((f) => (log.failure(f), okAsync([])))
      .andTee(release);
  };

  const enricherNames = () => adapters.enrichers.map((e) => e.name);

  const enqueueFor = (download: Download, item: MediaItem, applied: Applied[]): R<Enrichment[]> =>
    enqueue(
      db,
      { kind: "import", label: runLabel(download, item), downloadId: download.id },
      enrichmentsFor(download, enricherNames(), applied),
    ).map((q) => q.rows.filter((r) => r.state === "pending"));

  // The library directory as a person names it: relative to the root's
  // parent, without the tag.
  const dirLabel = (dir: string) => {
    const root = rootOf(allRoots(lib), dir) ?? dir;
    return relative(dirname(root), dir).replace(/\s*\[imdbid-tt\d+\]/g, "");
  };

  // Which rows a request means, and the run they would go under; nothing
  // is written. Rows still pending move to this run whoever queued them
  // first (see upsertEnrichment).
  const planEnrich = (req: EnrichRequest): RA<EnrichPlan> => {
    const names = req.only ?? enricherNames();
    const unknown = names.filter((n) => !enricherNames().includes(n));
    if (unknown.length)
      return errAsync(
        fail("enrich", `unknown enricher ${unknown.join(", ")}; configured: ${enricherNames().join(", ")}`),
      );
    const mine = (rs: Enrichment[]) => rs.filter((r) => names.includes(r.enricher));
    const manual = (label: string, downloadId: number | null): NewRun => ({ kind: "manual", label, downloadId });
    if (req.dirs !== undefined) {
      const dirs = req.dirs;
      const outside = dirs.find((dir) => rootOf(allRoots(lib), dir) === undefined);
      if (outside !== undefined) return errAsync(fail("enrich", `${outside} is not inside a library root`));
      return traverse(dirs, (dir) => backfillRows(meta, dir, names)).map((found) => ({
        run: manual([...new Set(dirs.map(dirLabel))].join(", "), null),
        rows: found.flatMap((f) => f.rows),
        skipped: found.flatMap((f) => f.skipped),
      }));
    }
    if (req.downloadId !== undefined) {
      const id = req.downloadId;
      return lift(getDownload(db, id)).andThen((download) => {
        if (!download) return errAsync(fail("enrich", `no download ${id}`));
        return lift(listEnrichments(db, { downloadId: id })).map((rows) => ({
          run: manual(runLabel(download, getItem(db, download.imdbId).unwrapOr(undefined)), id),
          rows: mine(req.force ? rows : rows.filter((r) => r.state === "pending")),
          skipped: [],
        }));
      });
    }
    return lift(listEnrichments(db, { state: "pending" })).map((rows) => ({
      run: manual("everything pending", null),
      rows: mine(rows),
      skipped: [],
    }));
  };

  // Rows another run holds are left to it; the rest start now, in the
  // background. How many started.
  const startEnrich = (rows: Enrichment[]): number => {
    const fresh = rows.filter((r) => !claimed.has(r.id));
    if (fresh.length) void enrich(fresh);
    return fresh.length;
  };

  // The player asks for this when it meets a file without its essential
  // enrichments; the rows run now, ahead of any backlog. A file whose rows
  // are all queued keeps them where they are: the player asks every time it
  // opens the file, and each ask must not be a new run. Settled rows are
  // forced: the player only asks when the file reads unindexed, so a done row
  // means its output went stale (a torrent client bumping the mtime) or never
  // landed, and a failed one gets another try.
  const essential = adapters.enrichers.filter((e) => e.essential).map((e) => e.name);
  const reindex = (item: MediaItem, key: string): RA<{ queued: number }> =>
    filesOf(lib, item)
      .andThen((fs) => {
        const path = fs.find((f) => f.key === key)?.path;
        return path ? okAsync(path) : errAsync(fail("not-found", `${item.imdbId} has no ${key}`));
      })
      .andThen((path) => {
        const queued = listEnrichments(db, { pathPrefix: path })
          .unwrapOr([])
          .filter((r) => r.path === path && essential.includes(r.enricher) && r.state === "pending");
        if (queued.length === essential.length) return okAsync(queued);
        const rows: NewEnrichment[] = essential.map((enricher) => ({
          downloadId: null,
          enricher,
          path,
          originalName: basename(path),
          releaseName: basename(path, extname(path)),
          imdbId: item.imdbId,
          episodeKey: null,
        }));
        const episodeKey = key === "movie" ? null : key;
        return lift(
          enqueue(
            db,
            { kind: "reindex", label: runLabel({ imdbId: item.imdbId, episodeKey }, item), downloadId: null },
            rows,
            true,
          ),
        ).map((q) => q.rows.filter((r) => r.state === "pending"));
      })
      .map((pending) => ({ queued: startEnrich(pending) }));

  // The plan, written: `rows` is what is pending afterwards, so what a
  // caller should run.
  const queueEnrich = (req: EnrichRequest): RA<Queued & { skipped: Skipped[] }> =>
    planEnrich(req).andThen(({ run, rows, skipped }) =>
      lift(enqueue(db, run, rows, req.force)).map((q) => ({
        ...q,
        rows: q.rows.filter((r) => r.state === "pending"),
        skipped,
      })),
    );

  // Same path as `download`, minus the prompts: nothing acceptable, or nothing
  // that fits on disk, is a reason to keep waiting, not an error; client
  // trouble is. `release` picks a specific candidate (by info hash or title)
  // instead of the top one; `by` is recorded on the download.requested event.
  const grab = (w: Want, o: GrabOptions): RA<Grabbed> =>
    clientFor(o)
      .andThen((client) => grabOnce(w, { ...o, client }))
      .andTee((r) => {
        if ("reason" in r) log.debug("grab.skipped", { imdb: w.item.imdbId, reason: r.reason });
      });

  const clientFor = (o: GrabOptions): RA<string | undefined> =>
    o.stream ? lift(downloaders()).map((all) => all.find((d) => d.open)?.name ?? o.client) : okAsync(o.client);

  const grabOnce = (w: Want, o: GrabOptions): RA<Grabbed> =>
    existing(w).asyncAndThen((dup) => {
      const what = wantKey(w) ?? "movie";
      if (dup && !o.replace)
        return okAsync({
          reason: `${what} already ${dup.state} (download ${dup.id})`,
        });
      return search(w, o.quality).andThen((searched) => {
        const found = {
          ...searched,
          scored: searched.scored.map((s) =>
            releaseKey(s.release) === o.skip ? { ...s, score: -1, rejected: "downloading now" } : s,
          ),
        };
        const { scored } = found;
        const picked = o.release === undefined ? undefined : scored.find((s) => releaseKey(s.release) === o.release);
        if (o.release !== undefined && !picked)
          return okAsync({
            reason: `${what}: release ${o.release} not offered`,
          });
        if (!picked && scored.every((s) => s.rejected))
          return okAsync({
            reason: `${what}: ${emptyReason(found)}`,
            code: found.outcomes.every((x) => x.error) ? "indexers_down" : "none_acceptable",
          });
        return downloader(o.client).andThen((d): RA<Grabbed> => {
          if (!picked)
            return diskGate(d, w, o.stream ? streamFirst(scored) : scored).andThen((g) =>
              "reason" in g
                ? okAsync({ reason: `${what}: ${g.reason}`, code: "no_space" as const })
                : addChosen(w, o, g.chosen, passedNote(what, g.passed), g.dir),
            );
          return downloadTo(d, w, picked.release.sizeBytes ?? 0).andThen((dir) =>
            o.force
              ? addChosen(w, o, picked, undefined, dir)
              : room(d, dir).andThen((free) =>
                  fits(free, picked)
                    ? addChosen(w, o, picked, undefined, dir)
                    : okAsync({
                        reason: `${what}: needs ${gb(picked.release.sizeBytes ?? 0)}, ${gb(free ?? 0)} free, ${gb(keep())} kept free`,
                        code: "no_space" as const,
                      }),
                ),
          );
        });
      });
    });

  const passedNote = (what: string, passed: Scored[]) => {
    const [best] = passed;
    return best && `${what}: ${best.release.title} (${gb(best.release.sizeBytes ?? 0)}) skipped, not enough space`;
  };

  const addChosen = (w: Want, o: GrabOptions, chosen: Scored, note?: string, dir?: string): RA<Grabbed> => {
    const what = wantKey(w) ?? "movie";
    // A torrent still in flight is that download's; adding it again would
    // only hand the client back the torrent it has.
    const held = active()
      .unwrapOr([])
      .find((x) => releaseKey(x.release) === releaseKey(chosen.release));
    if (held) return okAsync({ reason: `${what}: ${chosen.release.title} is already download ${held.id}` });
    return add(w, chosen, o.client, dir)
      .andThen((download) =>
        emit(db, "download.requested", o.quality ? { ...o.by, quality: o.quality } : o.by, download.id).map(() =>
          note ? { download, note } : { download },
        ),
      )
      .orElse((f) => (f.code === "already_downloading" ? okAsync({ reason: `${what}: ${f.message}` }) : errAsync(f)));
  };

  // A season nobody released as a pack comes episode by episode: the aired
  // ones not on disk or on their way; for a stream, only the episode it plays.
  const grabWant = (w: Want, o: GrabOptions & { episode?: number }): RA<{ want: Want; grabbed: Grabbed }[]> => {
    const season = w.season;
    return grab(w, o).andThen((grabbed) =>
      "code" in grabbed && grabbed.code === "none_acceptable" && season !== undefined && w.episode === undefined
        ? facts(w.item).andThen((f) =>
            traverse(
              planWants({
                item: w.item,
                ...f,
                seasons: [season],
                replace: false,
                packs: false,
                today: Temporal.Now.plainDateISO("UTC"),
              }).wants.filter((e) => !o.stream || e.episode === o.episode),
              (e) => grab(e, o).map((g) => ({ want: e, grabbed: g })),
            ),
          )
        : okAsync([{ want: w, grabbed }]),
    );
  };

  const grabFor: FollowDeps["grab"] = (w, f) =>
    grabWant(w, {
      quality: f.quality ?? undefined,
      client: f.client ?? undefined,
      by: { follow: f.id },
    }).map((rs) => rs.map((r) => r.grabbed));

  const followDeps: FollowDeps = {
    fresh: meta.fresh,
    episodes: meta.episodes,
    inFlight: (id) =>
      listDownloads(db, ["downloading", "imported"], id).map((downloads) => downloads.map((j) => j.episodeKey)),
    grab: grabFor,
    lib,
    get config() {
      return config.follow;
    },
  };

  // Search results carry no release dates (cinemeta's catalog omits them);
  // a movie's detail record does. One extra call, only for movies.
  const dated = (item: MediaItem): RA<MediaItem> =>
    item.kind === "movie" && item.released === undefined
      ? meta.fresh(item.imdbId, item.kind).map((fresh) => fresh ?? item)
      : okAsync(item);

  const follow = (raw: MediaItem, scope: Scope, pins: { quality?: string; client?: string } = {}): RA<Follow> =>
    dated(raw).andThen((item) =>
      lift(
        upsertItem(db, item)
          .andThen(() =>
            upsertFollow(db, {
              imdbId: item.imdbId,
              scope: scopeText(scope),
              since: scope.kind === "new" ? Temporal.Now.plainDateISO("UTC").toString() : null,
              quality: pins.quality ?? null,
              client: pins.client ?? null,
              releasableAt: releasableAt(item, config.follow.movie_wait_days) ?? null,
            }),
          )
          .andThen((f) =>
            emit(db, "follow.added", {
              follow: f.id,
              scope: f.scope,
              title: item.title,
            }).map(() => f),
          ),
      ),
    );

  // Never fails a pass: a metadata or indexer outage is logged and the rows
  // stay due.
  // `fresh` is someone asking to check now: the episode lists are fetched
  // again, not taken from this process's memo.
  const runFollowRows = (rows: Follow[], o: { fresh?: boolean } = {}): RA<FollowResult[]> =>
    runFollows(db, o.fresh ? { ...followDeps, episodes: uncached.episodes } : followDeps, rows)
      .andTee((results) => {
        for (const r of results)
          log.debug("follow.check", {
            follow: r.follow.id,
            scope: r.follow.scope,
            state: r.follow.state,
            grabbed: r.downloads.length,
            next: r.follow.nextAt,
            note: r.notes.join("; "),
          });
      })
      .orElse((f) => (log.failure(f), okAsync([])));

  const followDue = (): RA<FollowResult[]> => lift(dueFollows(db)).andThen((rows) => runFollowRows(rows));

  // Dry run: the plan plus the release each want would get, nothing written.
  const previewFollowNow = (raw: MediaItem, scope: Scope, profile?: string) =>
    dated(raw)
      .andThen((item) => previewFollow(followDeps, item, scope))
      .andThen((p) =>
        traverse(p.plan.wants, (w) =>
          candidates(w, profile).map((scored) => ({
            want: w,
            best: scored.find((s) => !s.rejected),
            total: scored.length,
          })),
        ).map((picks) => ({ ...p, picks })),
      );

  // A title's videos still downloading in a client that can read a file
  // before it completes, so a player can start on one now and find the same
  // key after the import. Read on every use, like the library roots, so the
  // web toggle applies to the next request.
  const inflight = (item: MediaItem): RA<InflightFile[]> =>
    lift(playbackView(config, db)).andThen((p) =>
      p.streamWhileDownloading
        ? lift(listDownloads(db, ["downloading"], item.imdbId)).andThen((downloads) =>
            settle(downloads.map((j) => inflightOf(item, j))).map((per) => per.flat()),
          )
        : okAsync([]),
    );
  const inflightOf = (item: MediaItem, download: Download): RA<InflightFile[]> =>
    downloader(download.client).andThen((d) => {
      const open = d.open;
      return open === undefined
        ? okAsync([])
        : torrentFor(d, download).andThen((t) =>
            traverse(videosOf(item, t), ({ subtitles, ...f }) =>
              staged(download, f.path).map((sidecars) => ({
                ...f,
                id: inflightId(download, f.path),
                sidecars,
                open: (path = f.path, opts?: { background?: boolean }) => open(download.clientId, path, opts),
                reannounce: () => reannounce(d, download),
                stageSubtitles: (input: string, opener: (path?: string) => RA<TorrentReader>) =>
                  stageSubtitles(item, download, f, subtitles, input, opener),
              })),
            ),
          );
    });

  const announced = new Map<number, number>();
  const reannounce = (d: Downloader, download: Download): RA<void> => {
    const now = Date.now();
    if (d.reannounce === undefined || now - (announced.get(download.id) ?? -Infinity) < REANNOUNCE_MIN_MS)
      return okAsync(undefined);
    announced.set(download.id, now);
    log.info("stream.reannounce", { download: download.id });
    return d.reannounce(download.clientId, { automatic: true });
  };

  // Subtitles of a file still downloading wait for its import in a folder of
  // their own, named by the file's path in the torrent; each is named after
  // the video, so the enricher's sidecar rules apply as beside a library file.
  const stagingRoot = (download: Download): string | undefined => {
    const root = join(staging, download.client, download.clientId);
    return isWithin(root, staging) && root !== staging ? root : undefined;
  };
  const stagingOf = (download: Download, path: string): string | undefined => {
    const root = stagingRoot(download);
    if (root === undefined) return undefined;
    const dir = join(root, path);
    return isWithin(dir, root) && dir !== root ? dir : undefined;
  };
  // Best-effort: a folder left behind holds nothing anyone reads.
  const unstage = (download: Download): RA<void> => {
    const root = stagingRoot(download);
    return root === undefined
      ? okAsync(undefined)
      : attemptAsync(
          "staging",
          patient(() => rm(root, { recursive: true, force: true })),
        ).orElse((f) => (log.failure(f), okAsync(undefined)));
  };
  const staged = (download: Download, path: string): RA<Sidecar[]> => {
    const dir = stagingOf(download, path);
    return dir === undefined
      ? okAsync([])
      : attemptAsync("inflight", readdir(dir))
          .orElse(() => okAsync([]))
          .map((names) =>
            names
              .filter((n) => isSubtitle(n) && n.startsWith(`${stem(path)}.`))
              .toSorted()
              .map((n) => ({ path: join(dir, n), ...tagOf(n) })),
          );
  };

  // The torrent's own subtitles are read whole, their pieces fetched ahead of
  // the video's; providers are asked at the same time, so a piece slow to
  // arrive holds neither up.
  const stageSubtitles = (
    item: MediaItem,
    download: Download,
    f: TorrentFile & { key: string },
    subtitles: TorrentFile[],
    input: string,
    open: (path?: string) => RA<TorrentReader>,
  ): RA<void> => {
    const dir = stagingOf(download, f.path);
    if (dir === undefined) return okAsync(undefined);
    const copy = (s: TorrentFile): RA<void> => {
      const dst = join(dir, `${stem(f.path)}${subtitleSuffix(s.path)}.${extOf(s.path)}`);
      return attemptAsync("inflight", Bun.file(dst).exists()).andThen((there) =>
        there
          ? okAsync(undefined)
          : open(s.path).andThen((r) =>
              r
                .read(0, s.bytes)
                .andThen((bytes) => attemptAsync("inflight", replaceFile(dst, bytes)))
                .andTee(() => void r.close().catch(() => {}))
                .orTee(() => void r.close().catch(() => {}))
                .map(() => undefined),
            ),
      );
    };
    const enricher = adapters.enrichers.find((e) => e.name === "subtitles");
    const ask = (): RA<void> =>
      enricher === undefined
        ? okAsync(undefined)
        : lift(listUsers(db))
            .andThen((users) =>
              attemptAsync("inflight", mkdir(dir, { recursive: true }))
                .andThen(() => open())
                .andThen((source) => {
                  const target = targetOf(
                    {
                      episodeKey: f.key,
                      path: join(dir, basename(f.path)),
                      originalName: basename(f.path),
                      releaseName: download.release.title,
                    },
                    item,
                  );
                  const close = () => void source.close().catch(() => {});
                  // A media file is untrusted input; see `attemptClaimed`.
                  return attemptAsync(
                    "subtitles",
                    (async () => enricher.apply({ ...target, ...askedBy(users), input, source }))(),
                  )
                    .andThen((r) => r)
                    .andTee(close)
                    .orTee(close);
                }),
            )
            .map((o) => log.debug("subtitles.staged", { file: basename(f.path), status: o.status, note: o.note }));
    // Staging that ends after its download settled, and so after its folder
    // went, would leave one that nobody removes.
    const leftover = () =>
      lift(getDownload(db, download.id)).andThen((j) =>
        j?.state === "downloading" ? okAsync(undefined) : unstage(download),
      );
    return ResultAsync.combine([
      settle(subtitles.filter((s) => s.bytes <= TORRENT_SUBTITLE_MAX_BYTES).map(copy), log.failure),
      ask(),
    ])
      .andThen(leftover)
      .orElse((e) => leftover().andThen(() => errAsync(e)));
  };

  // Keyframe indexes of files still downloading, by `InflightFile.id`; the
  // player builds them, import writes them beside the library file so
  // playback carries over and the essential enricher finds its work done. A
  // destination that already held another file keeps its own.
  const inflightIndexes = new Map<string, Pick<Keyframes, "offset" | "times" | "positions">>();
  const keepInflight = (download: Download, t: Torrent, applied: Applied[]): RA<void> =>
    settle(
      applied.flatMap((a) => {
        if (a.strategy === "exists" || !isVideo(a.src)) return [];
        const path = relative(t.downloadDir, a.src);
        const id = inflightId(download, path);
        const k = inflightIndexes.get(id);
        return [
          ...(k ? [writeKeyframes(a.dst, k).map(() => void inflightIndexes.delete(id))] : []),
          adoptSubtitles(download, path, a.dst),
        ];
      }),
      log.failure,
    ).map(() => undefined);
  // Staged subtitles are renamed with the video. One the torrent carried was
  // placed by the import plan already, under the same name.
  const adoptSubtitles = (download: Download, path: string, video: string): RA<void> =>
    staged(download, path)
      .andThen((subs) =>
        settle(
          subs.map((s) => {
            const dst = join(dirname(video), `${stem(video)}${basename(s.path).slice(stem(path).length)}`);
            return attemptAsync("import", Bun.file(dst).exists()).andThen((there) =>
              there
                ? okAsync(undefined)
                : attemptAsync(
                    "import",
                    Bun.file(s.path)
                      .bytes()
                      .then((bytes) => replaceFile(dst, bytes)),
                  ),
            );
          }),
          log.failure,
        ),
      )
      .andThen(() => {
        const dir = stagingOf(download, path);
        return dir === undefined
          ? okAsync(undefined)
          : attemptAsync(
              "import",
              patient(() => rm(dir, { recursive: true, force: true })),
            );
      });

  type Advanced = { download: Download; rows: Enrichment[] };

  // `rows` are what this import queued, for the caller to enrich; empty when
  // another arrival had already imported the download.
  const importDownload = (d: Downloader, download: Download, t: Torrent): RA<Advanced> =>
    inSpan("import", { attributes: { ...downloadAttributes(download), "skoop.import.strategy": strategy() } }, () =>
      placeDownload(d, download, t),
    );
  // The root this import writes into (see pickRoot); `files` are what it
  // places, so their size is what has to fit.
  const destination = (download: Download, item: MediaItem, t: Torrent, files: TorrentFile[]): RA<string> => {
    const roots = rootsOf(lib, item.kind);
    const bytes = files.reduce((n, f) => n + f.bytes, 0);
    return foldersOf(lib, item)
      .andThen((held) =>
        rootFacts(roots, t.downloadDir, strategy(), { held, placed: download.paths, chosen: chosenFor(item.kind) }),
      )
      .map((facts) => pickRoot(facts, bytes, keep()))
      .andThen((root) =>
        root ? okAsync(root) : errAsync(fail("import", `cannot write to ${roots.join(", ")}; is the drive connected?`)),
      );
  };

  // A file the client renamed into the library before stays as it is there, also
  // when it was deleted since: a pack that finishes does not bring it back.
  const placeAll = (d: Downloader, download: Download, t: Torrent, plan: Plan, root: string): RA<Applied[]> => {
    const moved = new Map(t.files.flatMap((f) => (f.movedTo ? [[join(t.downloadDir, f.path), f.movedTo]] : [])));
    const before = plan.moves.flatMap((m): Applied[] => {
      const dst = moved.get(m.src);
      return dst === undefined ? [] : [{ src: m.src, dst, strategy: "dedupe" }];
    });
    const { moveFile } = d;
    return ResultAsync.combine([
      traverse(before, (a) => exists(a.dst).map((there) => (there ? [a] : []))),
      applyPlan(
        strategy(),
        { ...plan, moves: plan.moves.filter((m) => !moved.has(m.src)) },
        [root],
        moveFile && ((m) => moveFile(download.clientId, m.src, m.dst)),
      ),
    ]).map(([kept, applied]) => [...kept.flat(), ...applied]);
  };

  const placeDownload = (d: Downloader, download: Download, t: Torrent): RA<Advanced> =>
    getItem(db, download.imdbId)
      .andThen((item) =>
        item ? ok(item) : err(fail("import", `item ${download.imdbId} missing for download ${download.id}`)),
      )
      .asyncAndThen((item): RA<Advanced> => {
        annotate({ "skoop.title": item.title });
        const sizes = new Map(t.files.map((f) => [join(t.downloadDir, f.path), f.bytes]));
        return destination(download, item, t, t.files).andThen((root) => {
          const plan = planImport({ root, templates: templates() }, item, t.name, [...sizes.keys()], (f) =>
            sizes.get(f),
          );
          if (plan.moves.length === 0)
            return errAsync(
              fail("import", `nothing importable in ${t.name}: ${plan.skipped.map((s) => s.reason).join("; ")}`),
            );
          return placeAll(d, download, t, plan, root).andThen((applied) => {
            const paths = applied.map((a) => a.dst);
            const record = () =>
              emit(
                db,
                "download.imported",
                { paths, skipped: plan.skipped, strategy: applied[0]?.strategy },
                download.id,
              );
            // Rows go in before the download flips: a crash in between leaves the download
            // `downloading` and the rows queued, and the re-import upserts the
            // same rows. The other order can leave an imported download nothing
            // would ever enrich.
            return keepInflight(download, t, applied)
              .andThen(() =>
                lift(
                  enqueueFor(download, item, applied).andThen((rows) =>
                    transition(db, download.id, "downloading", "imported", paths).map((won) => ({ rows, won })),
                  ),
                ),
              )
              .andThen((r) => unstage(download).map(() => r))
              .andThen(({ rows, won }) =>
                won
                  ? record()
                      .andTee(() => diskChanged(item))
                      .asyncAndThen(() => refreshPlayers(paths))
                      .map(() => rows)
                  : okAsync([]),
              )
              .andThen((rows) => requireDownload(db, download.id).map((j) => ({ download: j, rows })));
          });
        });
      });

  // A show's finished episodes are placed while the rest of its torrent still
  // downloads; the full import at the end finds them in place. `move` would take
  // files from under the client, so it waits for the end.
  const placeFinished = (d: Downloader, download: Download, t: Torrent): RA<Advanced> =>
    lift(getItem(db, download.imdbId)).andThen((item): RA<Advanced> => {
      if (strategy() === "move" || item?.kind !== "series") return okAsync({ download, rows: [] });
      const finished = t.files.filter(
        (f) =>
          f.bytes > 0 &&
          f.doneBytes === f.bytes &&
          f.movedTo === undefined &&
          episodeKeyOf(t.name, join(t.downloadDir, f.path)) !== undefined,
      );
      if (finished.length === 0) return okAsync({ download, rows: [] });
      return destination(download, item, t, finished).andThen((root) => {
        const files = finished.map((f) => join(t.downloadDir, f.path));
        const moves = planImport({ root, templates: templates() }, item, t.name, files).moves.filter(
          (m) => !download.paths.includes(m.dst),
        );
        if (moves.length === 0) return okAsync({ download, rows: [] });
        return inSpan(
          "import",
          {
            attributes: {
              ...downloadAttributes(download),
              "skoop.import.strategy": strategy(),
              "skoop.import.partial": true,
            },
          },
          () =>
            placeAll(d, download, t, { moves, skipped: [] }, root).andThen((applied) => {
              const fresh = applied.map((a) => a.dst);
              const paths = [...download.paths, ...fresh];
              return keepInflight(download, t, applied)
                .andThen(() =>
                  lift(
                    enqueueFor(download, item, applied).andThen((rows) =>
                      transition(db, download.id, "downloading", "downloading", paths).map((won) => ({ rows, won })),
                    ),
                  ),
                )
                .andThen(({ rows, won }) =>
                  won
                    ? emit(db, "download.partial", { paths: fresh, strategy: applied[0]?.strategy }, download.id)
                        .andTee(() => diskChanged(item))
                        .asyncAndThen(() => refreshPlayers(fresh))
                        .map(() => rows)
                    : okAsync([]),
                )
                .andThen((rows) => requireDownload(db, download.id).map((j) => ({ download: j, rows })));
            }),
        );
      });
    });

  const finishDownload = (d: Downloader, download: Download): RA<Download> =>
    d
      .remove(download.clientId, strategy() !== "move")
      .andThen(() => transition(db, download.id, "imported", "done"))
      .andThen((won) => (won ? emit(db, "download.done", {}, download.id) : ok(undefined)))
      .andThen(() => requireDownload(db, download.id));

  const step = (download: Download, t: Torrent, d: Downloader): RA<Advanced> => {
    if (download.state === "downloading" && t.downloaded)
      return importDownload(d, download, t).andThen(({ download: j, rows }) =>
        (t.seeded ? finishDownload(d, j) : okAsync(j)).map((done) => ({ download: done, rows })),
      );
    if (download.state === "downloading") return placeFinished(d, download, t);
    if (download.state === "imported" && (t.seeded || strategy() === "move"))
      return finishDownload(d, download).map((j) => ({ download: j, rows: [] }));
    return okAsync({ download, rows: [] });
  };

  // Hooks, engine edges and reconcile passes all land here, often at once:
  // the engine reports `downloaded` and `seeded` in the same tick. The files
  // are placed before `transition` can pick a winner, so one download advances at a
  // time, from its state as the previous arrival left it. Enrichment runs
  // after the lane is free: ffmpeg over a film would hold up every pass.
  const lane = serialize<number>();
  const advance = (download: Download, t: Torrent, d: Downloader): RA<Download> =>
    inSpan("advance", { attributes: { ...downloadAttributes(download), "skoop.state.from": download.state } }, (span) =>
      lane(download.id, () => lift(requireDownload(db, download.id)).andThen((fresh) => step(fresh, t, d)))
        .andThen(({ download: j, rows }) => enrich(rows).map(() => j))
        .andTee((j) => span.setAttribute("skoop.state", j.state)),
    );

  const active = () => listDownloads(db, ["downloading", "imported"]);

  // The three facts a get, a follow or a season grid plans from: what aired,
  // what disk has, what is on its way.
  // A person asking for it, unlike a follow, is not refused for a drive that is
  // unplugged, unless Skoop knows the title was on it.
  const wasOn =
    ({ imdbId }: MediaItem) =>
    (root: string): boolean =>
      Result.combine([listDownloads(db, undefined, imdbId), listEnrichments(db, { pathPrefix: root })])
        .map(([downloads, enrichments]) =>
          [
            ...downloads.flatMap((j) => [...j.paths, ...(j.downloadDir ? [j.downloadDir] : [])]),
            ...enrichments.filter((e) => e.imdbId === imdbId).map((e) => e.path),
          ].some((path) => isWithin(path, root)),
        )
        .unwrapOr(true);

  const facts = (item: MediaItem): RA<Facts> =>
    ResultAsync.combine([
      item.kind === "movie" ? okAsync<Episode[]>([]) : meta.episodes(item.imdbId),
      owned(lib, item, wasOn(item)),
      lift(followDeps.inFlight(item.imdbId)),
    ]).map(([episodes, have, coming]) => ({ episodes, have, active: coming }));

  // A stream nothing plays while it arrives would leave its player waiting
  // for the import.
  const streamable = (r: Request): RA<void> => {
    if (!r.stream) return okAsync(undefined);
    return lift(playbackView(config, db)).andThen((p) =>
      p.streamWhileDownloading
        ? lift(downloaders()).andThen((all) =>
            all.some((d) => d.open)
              ? okAsync(undefined)
              : errAsync(invalid("no torrent client here plays a download before it finishes", "stream_unsupported")),
          )
        : errAsync(invalid("playing while downloading is turned off", "streaming_off")),
    );
  };

  // The wants a request adds up to, each grabbed; what was not is said why.
  const request = (item: MediaItem, r: Request): RA<Requested> =>
    streamable(r)
      .andThen(() => facts(item))
      .map((f) =>
        (r.stream ? streamWants : planWants)({
          item,
          ...f,
          seasons: r.seasons,
          episode: r.episode,
          replace: r.replace === true,
          today: Temporal.Now.plainDateISO("UTC"),
        }),
      )
      .andThen(({ wants, notes }) =>
        traverse(wants, (w) =>
          grabWant(w, r).map((rs) =>
            rs.map(({ want, grabbed }): Grabbed | { skipped: Requested["skipped"][number] } =>
              "download" in grabbed
                ? { download: grabbed.download, note: grabbed.note }
                : { skipped: { want: wantKey(want) ?? "movie", reason: grabbed.reason } },
            ),
          ),
        ).map((nested) => {
          const results = nested.flat();
          return {
            downloads: results.flatMap((x) => ("download" in x ? [x.download] : [])),
            skipped: results.flatMap((x) => ("skipped" in x ? [x.skipped] : [])),
            notes: [...notes, ...results.flatMap((x) => ("note" in x && x.note ? [x.note] : []))],
          };
        }),
      );

  const onHook = (clientName: string, clientId: string, event: HookEvent): RA<Download | undefined> =>
    downloader(clientName).andThen((d) =>
      active().asyncAndThen((downloads) => {
        const download = downloads.find((j) => j.client === d.name && j.clientId === clientId);
        if (!download) return okAsync(undefined);
        return emit(db, `hook.${event}`, {}, download.id)
          .asyncAndThen(() => torrentFor(d, download))
          .andThen((t) => advance(download, t, d));
      }),
    );

  // Gone after import means the client (or the user) removed it once seeded:
  // that is the download finishing, not failing. Gone while still downloading is.
  const vanished = (j: Download, reason = "torrent vanished from client"): RA<Download> => {
    const [to, type] =
      j.state === "imported" ? (["done", "download.done"] as const) : (["failed", "download.failed"] as const);
    return lift(
      transition(db, j.id, j.state, to)
        .andThen(() => emit(db, type, { reason }, j.id))
        .andThen(() => requireDownload(db, j.id)),
    ).andThen((settled) => unstage(j).map(() => settled));
  };

  // A download whose client was since removed from the setup can never be advanced
  // or told to stop; it is settled the same way as a torrent gone from a client
  // that is still there. Whatever the old client holds is the user's to clear.
  const orphaned = (all: Downloader[]): RA<Download[]> =>
    active().asyncAndThen((downloads) =>
      settle(
        downloads
          .filter((j) => !all.some((d) => d.name === j.client))
          .map((j) => vanished(j, "its client is no longer configured")),
        log.failure,
      ),
    );

  const reconcile = (): RA<Download[]> =>
    lift(downloaders())
      .andThen((all) =>
        settle(
          [
            ...all.map((d) =>
              d.list().andThen((ts) =>
                active().asyncAndThen((downloads) =>
                  settle(
                    downloads
                      .filter((j) => j.client === d.name)
                      .map((j) => {
                        const t = ts.find((x) => x.clientId === j.clientId);
                        if (!t) return vanished(j);
                        return tick(j, t).andThen((fresh) => {
                          if (t.driveGone) return okAsync(fresh);
                          return stuck(fresh, t) ? unstick(fresh) : advance(fresh, t, d);
                        });
                      }),
                    log.failure,
                  ),
                ),
              ),
            ),
            orphaned(all),
          ],
          log.failure,
        ),
      )
      .map((lists) => lists.flat())
      .andThen((downloads) =>
        lift(dueEnrichments(db))
          .andThen(enrich)
          .map(() => downloads),
      )
      .andThen((downloads) => followDue().map((grabbed) => [...downloads, ...grabbed.flatMap((r) => r.downloads)]));

  // Timer, inotify, hooks and the API all ask for a pass; two at once would
  // run the same due enrichments twice (racing ffmpeg on one file).
  const processAll = coalesce(reconcile);

  // The torrent out of its client and the download failed, `type` saying why.
  const drop = (download: Download, deleteData: boolean, type: string, payload: Record<string, unknown>) =>
    downloader(download.client)
      .andThen((d) => d.remove(download.clientId, deleteData))
      .orElse((f) => (f.scope === "client" ? okAsync(undefined) : errAsync(f)))
      .andThen(() =>
        transition(db, download.id, download.state, "failed")
          .andThen((won) => (won ? emit(db, type, payload, download.id) : ok(undefined)))
          .andThen(() => requireDownload(db, download.id)),
      )
      .andThen((j) => unstage(download).map(() => j));

  const abandon = (download: Download, deleteData: boolean): RA<Download> =>
    drop(download, deleteData, "download.abandoned", { deleteData });

  // Another release of the same want, in place of a download still in flight:
  // `release` when named, else the best left. The new torrent goes in first,
  // so a grab that fails leaves the old download as it was.
  const swap = (download: Download, o: { release?: string; reason: string; force?: boolean }): RA<Download> => {
    if (download.state !== "downloading")
      return errAsync(
        invalid(`download ${download.id} is ${download.state}, not downloading`, "download_not_downloading", {
          id: download.id,
          state: download.state,
        }),
      );
    const key = download.episodeKey?.match(/^S(\d+)(?:E(\d+))?$/);
    // The profile it was grabbed with, when one was pinned; a swap of a swap inherits it.
    const quality = listEvents(db, download.id)
      .unwrapOr([])
      .find((e) => e.type === "download.requested")?.payload.quality;
    return lift(getItem(db, download.imdbId))
      .andThen((item) => (item ? okAsync(item) : errAsync(fail("swap", `item ${download.imdbId} missing`))))
      .andThen((item) =>
        grab(
          {
            item,
            season: key?.[1] ? Number(key[1]) : undefined,
            episode: key?.[2] ? Number(key[2]) : undefined,
          },
          {
            replace: true,
            release: o.release,
            force: o.force,
            quality: typeof quality === "string" ? quality : undefined,
            client: download.client,
            skip: releaseKey(download.release),
            by: { swap: download.id, reason: o.reason },
          },
        ),
      )
      .andThen((r) =>
        "reason" in r
          ? errAsync(
              invalid(r.reason, r.code === "indexers_down" || r.code === "no_space" ? r.code : "nothing_to_swap", {
                id: download.id,
              }),
            )
          : drop(download, true, "download.swapped", { to: r.download.id, reason: o.reason }).map(() => r.download),
      );
  };

  // New bytes restart the stuck clock. A paused download's clock is held at
  // now, so one resumed after hours gets the whole window again.
  const tick = (j: Download, t: Torrent): RA<Download> => {
    const bytes = Math.round(t.progress * (t.sizeBytes ?? 0));
    return j.state === "downloading" && (bytes > j.progressBytes || t.paused || t.driveGone)
      ? lift(markProgress(db, j.id, Math.max(bytes, j.progressBytes)))
      : okAsync(j);
  };

  const stuckAfter = () => config.handoff.stuck_after_min.total("minutes");
  const stuck = (j: Download, t: Torrent) =>
    stuckAfter() > 0 &&
    j.state === "downloading" &&
    !t.paused &&
    !t.driveGone &&
    !t.downloaded &&
    Temporal.Instant.from(j.progressAt ?? j.createdAt)
      .until(Temporal.Now.instant())
      .total("minutes") >= stuckAfter();

  // Any failure but an answered search with nothing left leaves the download
  // for the next pass, which does not say it is stuck again.
  const unstick = (j: Download): RA<Download> =>
    lift(
      listEvents(db, j.id).andThen((es) =>
        es.at(-1)?.type === "download.stuck"
          ? ok(undefined)
          : emit(db, "download.stuck", { minutes: stuckAfter() }, j.id),
      ),
    )
      .andThen(() => swap(j, { reason: `stuck ${stuckAfter()} min` }))
      .andThen(() => requireDownload(db, j.id))
      .orElse((f) =>
        f.code === "nothing_to_swap"
          ? drop(j, true, "download.failed", { reason: `stuck ${stuckAfter()} min; no other release` })
          : errAsync(f),
      );

  const pause = (download: Download, paused: boolean): RA<Download> =>
    downloader(download.client)
      .andThen((d) =>
        d.pause ? d.pause(download.clientId, paused) : errAsync(fail("client", "its client cannot pause it from here")),
      )
      .andThen(() => requireDownload(db, download.id));

  // A show's files carry the episode import would place them as.
  const withKeys = (t: Torrent, item: MediaItem | undefined): Torrent =>
    item?.kind === "series"
      ? { ...t, files: t.files.map((f) => ({ ...f, key: episodeKeyOf(t.name, join(t.downloadDir, f.path)) })) }
      : t;

  // One download with everything the client knows about it. The torrent list is
  // read once for all downloads; the `items` row may be missing for a download whose
  // title was never cached.
  const views = (downloads: Download[]): RA<DownloadView[]> =>
    lift(downloaders())
      .andThen((all) =>
        settle(
          all.map((d) => d.list()),
          log.failure,
        ).map((lists) => ({ lists, streams: new Set(all.filter((d) => d.open).map((d) => d.name)) })),
      )
      .andThen(({ lists, streams }) => lift(listEnrichments(db)).map((subs) => ({ lists, streams, subs })))
      .map(({ lists, streams, subs }) => {
        const torrents = new Map(lists.flat().map((t) => [t.clientId, t]));
        const byDownload = Map.groupBy(subs, (e) => e.downloadId);
        return downloads.map((download) => {
          const item = getItem(db, download.imdbId).unwrapOr(undefined);
          // A finished download's torrent id may belong to a later download of the same torrent.
          const torrent =
            download.state === "downloading" || download.state === "imported"
              ? torrents.get(download.clientId)
              : undefined;
          return {
            download,
            item,
            torrent: torrent && withKeys(torrent, item),
            subs: byDownload.get(download.id) ?? [],
            stream: streams.has(download.client),
          };
        });
      });

  // How far each episode of a show is, by its file in a download still bringing it.
  // Asks the clients only while something of the title is downloading.
  const episodeProgress = (item: MediaItem): RA<Map<string, number>> =>
    item.kind === "movie"
      ? okAsync(new Map())
      : lift(listDownloads(db, ["downloading"], item.imdbId))
          .andThen((downloads) => (downloads.length > 0 ? views(downloads) : okAsync([])))
          .map(
            (vs) =>
              new Map(
                vs
                  .flatMap((v) => v.torrent?.files ?? [])
                  .flatMap((f): [string, number][] => (f.key && f.bytes > 0 ? [[f.key, f.doneBytes / f.bytes]] : [])),
              ),
          );

  // Where each configured player would open this title; players that do not
  // know it (or are down) are simply absent.
  const locate = (item: MediaItem): RA<{ player: string; url: string }[]> =>
    settle(
      adapters.players.map((p) => p.locate(item).map((url) => (url ? [{ player: p.name, url }] : []))),
      log.failure,
    ).map((lists) => lists.flat());

  // Everything Skoop knows about a title, gone: torrents still seeding
  // (with their data), its folder on every root, and the players told.
  // Follows stay; deleting a season is not unsubscribing from the show.
  const deleteTitle = (item: MediaItem): RA<{ folders: string[]; abandoned: number }> =>
    lift(listDownloads(db, ["downloading", "imported"], item.imdbId))
      .andThen((downloads) => traverse(downloads, (j) => abandon(j, true)).map(() => downloads.length))
      .andThen((abandoned) =>
        foldersOf(lib, item).andThen((folders) =>
          folders.length
            ? traverse(folders, (folder) =>
                attemptAsync(
                  "library",
                  patient(() => rm(folder, { recursive: true, force: true })),
                ),
              )
                .andTee(() => diskChanged(item))
                .orTee(() => diskChanged(item))
                .andThen(() => emit(db, "title.deleted", { folders }, undefined))
                .andThen(() => refreshPlayers(folders))
                .map(() => ({ folders, abandoned }))
            : okAsync({ folders, abandoned }),
        ),
      );

  // Videos with their sidecar subtitles and derived files. A file holding
  // several episodes is listed once per episode, and removed once.
  const removeFiles = (hit: MediaFile[]): RA<string[]> => {
    const videos = [...new Map(hit.map((f) => [f.path, f])).values()];
    const own = videos.flatMap((f) => [f.path, ...f.sidecars.map((s) => s.path)]);
    return traverse(videos, (f) => derivedOf(f.path))
      .map((sheets) => [...own, ...sheets.flat()])
      .andThen((paths) =>
        traverse(paths, (p) =>
          attemptAsync(
            "library",
            patient(() => rm(p, { force: true })),
          ),
        ).map(() => paths),
      );
  };

  // One episode's video, its sidecar subtitles and derived files, gone; a
  // pack that holds several episodes in one file is left alone (nothing here
  // is that file).
  const deleteEpisode = (item: MediaItem, key: string): RA<{ removed: string[] }> =>
    filesOf(lib, item).andThen((files) => {
      const hit = files.filter((f) => f.key === key);
      if (hit.length === 0) return errAsync(fail("library", `${item.title} ${key} is not on disk`));
      return removeFiles(hit)
        .andTee(() => diskChanged(item))
        .orTee(() => diskChanged(item))
        .andThen((paths) =>
          emit(db, "episode.deleted", { imdbId: item.imdbId, key, paths }, undefined).map(() => paths),
        )
        .andThen((paths) => refreshPlayers(paths).map(() => ({ removed: paths })));
    });

  // The follows that would fetch the season again stop wanting it; paused
  // ones too, or resuming would bring it back. How many changed.
  const skipInFollows = (item: MediaItem, season: number): R<number> =>
    listFollows(db, { imdbId: item.imdbId }).andThen((follows) =>
      Result.combine(
        follows
          .filter((f) => f.state !== "done")
          .map((f) =>
            parseScope(f.scope)
              .map((scope) => skipSeason(scope, f.skip, season))
              .andThen((patch) => (patch ? updateFollow(db, f.id, patch).map(() => 1) : ok(0))),
          ),
      ).map((changed) => changed.reduce((a, b) => a + b, 0)),
    );

  // Every episode file of the season, as deleteEpisode deletes one, and the
  // downloads still bringing that season or its episodes. A whole-show
  // download is kept: it brings other seasons too. Follows stay, minus the season.
  const deleteSeason = (
    item: MediaItem,
    season: number,
  ): RA<{ removed: string[]; abandoned: number; skipped: number }> => {
    const prefix = seasonKey(season);
    const inSeason = (key: string | null) => key === prefix || (key?.startsWith(`${prefix}E`) ?? false);
    return lift(listDownloads(db, ["downloading", "imported"], item.imdbId))
      .map((downloads) => downloads.filter((j) => inSeason(j.episodeKey)))
      .andThen((downloads) => traverse(downloads, (j) => abandon(j, true)).map(() => downloads.length))
      .andThen((abandoned) =>
        ResultAsync.combine([filesOf(lib, item), foldersOf(lib, item)]).andThen(([files, folders]) => {
          const hit = files.filter((f) => inSeason(f.key));
          if (hit.length === 0 && abandoned === 0)
            return errAsync(fail("not-found", `${item.title} ${prefix} is not on disk`));
          // The derived-files folder before the one holding it; rmdir takes only
          // what was left empty, and the title folders stay even then.
          const dirs = [...new Set(hit.flatMap((f) => [dirname(derived(f.path, "")), dirname(f.path)]))].filter(
            (d) => !folders.includes(d),
          );
          return removeFiles(hit)
            .andTee(() => diskChanged(item))
            .orTee(() => diskChanged(item))
            .andThen((paths) =>
              traverse(dirs, (d) => attemptAsync("library", rmdir(d)).orElse(() => okAsync(undefined))).map(
                () => paths,
              ),
            )
            .andThen((paths) =>
              lift(skipInFollows(item, season)).andThen((skipped) =>
                emit(db, "season.deleted", { imdbId: item.imdbId, season, paths, abandoned, skipped }, undefined).map(
                  () => ({ removed: paths, abandoned, skipped }),
                ),
              ),
            )
            .andThen((r) => refreshPlayers(r.removed).map(() => r));
        }),
      );
  };

  // Profiles a user may pick from, with their labels, and the one a want gets by default.
  const profiles = (w: Want): { options: { id: string; label: string }[]; default: string } => {
    const view = qualityView(config, db).unwrapOr({ default: { name: DEFAULT_PROFILE }, profiles: [] });
    return {
      options: view.profiles.map(({ id, label }) => ({ id, label })),
      default: profileFor(w)
        .map((p) => p.name)
        .unwrapOr(view.default.name),
    };
  };

  return {
    meta,
    inflight,
    inflightIndexes,
    candidates,
    search,
    emptyReason,
    indexers: () => activeIndexers(config, db),
    locate,
    deleteTitle,
    deleteEpisode,
    deleteSeason,
    profiles,
    grab,
    request,
    reindex,
    views,
    episodeProgress,
    diskGate,
    room,
    downloadTo,
    get keep() {
      return keep();
    },
    existing,
    facts,
    downloader,
    onHook,
    processAll,
    refreshPlayers,
    organize,
    get players() {
      return adapters.players.map((p) => p.name);
    },
    enrich,
    planEnrich,
    queueEnrich,
    startEnrich,
    claimed: (id: number) => claimed.has(id),
    inFlight: (): InFlight => running,
    watchEnrich,
    watchDisk,
    get enrichers() {
      return adapters.enrichers;
    },
    follow,
    dated,
    previewFollow: previewFollowNow,
    runFollows: runFollowRows,
    abandon,
    swap,
    pause,
    profileFor,
    lib,
  };
};
