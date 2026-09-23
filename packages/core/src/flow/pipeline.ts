import { rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { Adapters, Images } from "../adapters";
import type { Config } from "../config";
import {
  type Db,
  dueEnrichments,
  dueFollows,
  emit,
  getItem,
  getJob,
  insertJob,
  listEnrichments,
  listJobs,
  type NewEnrichment,
  type NewRun,
  requireJob,
  transition,
  upsertFollow,
  upsertItem,
} from "../db";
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
  ResultAsync,
  serialize,
  settle,
  traverse,
} from "../result";
import { log } from "../log";
import { annotate, inSpan } from "../telemetry";
import type { Downloader, Episode, HookEvent, ImdbId, MediaItem, MetadataService, Torrent, Want } from "../types";
import type { Enrichment, Follow, Job } from "../db/schema";
import { freeBytes } from "../plan/disk";
import { filesOf, folderOf, owned, wantKey } from "../plan/library";
import { effectiveLibrary } from "./library";
import { effectiveQuality, qualityView } from "./quality";
import { activeDownloaders } from "./downloads";
import { derivedOf } from "../plan/trickplay";
import {
  backfillRows,
  type EnrichHooks,
  enqueue,
  enrichmentsFor,
  type Queued,
  runAll,
  runLabel,
  type Skipped,
} from "./enrich";
import type { InFlight } from "./runs";
import { type FollowDeps, type FollowResult, previewFollow, runFollows } from "./follow";
import { releasableAt, type Scope, scopeText } from "../plan/scope";
import { type Applied, applyPlan, planImport, type Strategy } from "../plan/import";
import { cached, metadataService } from "./metadata";
import { templatesFrom } from "../vocabulary/naming";
import { BUILTIN, DEFAULT_PROFILE, type Profile, resolveProfile, type Scored } from "../vocabulary/quality";
import { findReleases, type Found } from "../plan/search";
import { activeIndexers } from "./indexers";
import { wantMinutes } from "../plan/wants";

export type Pipeline = ReturnType<typeof pipeline>;

export type Facts = {
  episodes: Episode[];
  have: Set<string>;
  active: (string | null)[];
};

export type GrabOptions = {
  profile?: string;
  client?: string;
  replace?: boolean;
  release?: string;
  by: Record<string, unknown>;
};

export type JobView = {
  job: Job;
  item?: MediaItem;
  torrent?: Torrent;
  subs: Enrichment[];
};

// What `skoop library enrich` and POST /api/enrich ask for: a job's rows, every
// tagged video under a library directory, or everything pending; `only`
// narrows to some enrichers, `force` re-queues rows already settled.
export type EnrichRequest = { dir?: string; jobId?: number; only?: string[]; force?: boolean };
export type EnrichPlan = { run: NewRun; rows: (NewEnrichment | Enrichment)[]; skipped: Skipped[] };

// One job's spans are traces of their own (a search, a hook, a pass, days
// apart); these are what finds them all again.
const jobAttributes = (job: Job) => ({
  "skoop.job": job.id,
  "skoop.imdb": job.imdbId,
  "skoop.key": job.episodeKey ?? "movie",
  "skoop.torrent": job.clientId,
});
const releaseKey = (r: Job["release"]) => r.infoHash?.toLowerCase() ?? r.title;

const torrentFor = (d: Downloader, job: Job): RA<Torrent> =>
  d.list().andThen((ts) => {
    const t = ts.find((x) => x.clientId === job.clientId);
    return t ? ok(t) : err(fail(d.name, `torrent ${job.clientId} not found for job ${job.id}`));
  });

export const pipeline = (config: Config, adapters: Adapters, db: Db, images?: Images) => {
  const uncached = cached(db, metadataService(adapters.metadata), images);
  // Not persisted (episode lists grow), but within one process `download` asks for
  // the same list once to plan seasons and once more per season to score.
  const episodeLists = new Map<ImdbId, RA<Episode[]>>();
  const meta: MetadataService = {
    ...uncached,
    episodes: (imdbId) => {
      const hit = episodeLists.get(imdbId);
      if (hit) return hit;
      const fetched = uncached.episodes(imdbId).orTee(() => episodeLists.delete(imdbId));
      episodeLists.set(imdbId, fetched);
      return fetched;
    },
  };
  // Getters, so a root moved from the web app applies to the next import
  // or scan; consumers keep reading `lib.movies` as a plain field.
  const lib = {
    get movies() {
      return effectiveLibrary(config, db).unwrapOr(config.library).movies;
    },
    get shows() {
      return effectiveLibrary(config, db).unwrapOr(config.library).shows;
    },
    templates: templatesFrom(config.naming),
  };
  const roots = () => [lib.movies, lib.shows];

  // `flag` is --quality; a title pinned in [titles] wins over it.
  const profileFor = (w: Want, flag?: string): R<{ name: string; profile: Profile }> =>
    effectiveQuality(config, db).andThen(({ quality, profiles }) => {
      const kind = w.item.kind === "movie" ? "movie" : "episode";
      const picked = resolveProfile(quality, profiles, kind, {
        title: config.titles[w.item.imdbId]?.profile,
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

  const sameWant = (w: Want) => (j: Job) => j.imdbId === w.item.imdbId && j.episodeKey === wantKey(w);

  // Releases behind failed or abandoned jobs for the same item are not tried
  // again; the next candidate gets its turn.
  const burned = (w: Want): R<Set<string>> =>
    listJobs(db, ["failed"], w.item.imdbId).map(
      (jobs) => new Set(jobs.filter(sameWant(w)).map((j) => releaseKey(j.release))),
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
    listJobs(db, ["downloading"]).map((jobs) => jobs.reduce((sum, j) => sum + (j.release.sizeBytes ?? 0), 0));

  // Reserve room for what is still downloading, and for the copy fallback
  // when the library sits on another filesystem.
  const fits = (dir: string, size: number): RA<boolean> =>
    freeBytes(dir).andThen((free) =>
      free === undefined
        ? ok(true)
        : inFlightBytes().map((inFlight) => free - inFlight - size >= config.disk.min_free_gb * 1e9),
    );

  const diskGate = (d: Downloader, scored: Scored[]): RA<Scored> =>
    d.downloadDir().andThen((dir) =>
      scored
        .filter((s) => !s.rejected)
        .reduce<RA<Scored | undefined>>(
          (acc, s) =>
            acc.andThen((found) =>
              found ? okAsync(found) : fits(dir, s.release.sizeBytes ?? 0).map((room) => (room ? s : undefined)),
            ),
          okAsync(undefined),
        )
        .andThen((s) =>
          s
            ? ok(s)
            : err(
                fail(
                  "disk",
                  `no candidate fits: need ${config.disk.min_free_gb} GB free in ${dir} after in-flight downloads`,
                ),
              ),
        ),
    );

  // A span per job: one `download` can add a season's worth, and each job's later
  // traces are found by the id this span carries.
  const add = (w: Want, chosen: Scored, clientName?: string): RA<Job> =>
    inSpan(
      "add job",
      { attributes: { "skoop.imdb": w.item.imdbId, "skoop.key": wantKey(w) ?? "movie", "skoop.title": w.item.title } },
      (span) => addJob(w, chosen, clientName).andTee((job) => span.setAttributes(jobAttributes(job))),
    );
  const addJob = (w: Want, chosen: Scored, clientName?: string): RA<Job> =>
    downloader(clientName).andThen((d) =>
      d.add(chosen.release, { seedRatio: config.handoff.seed_ratio }).andThen((clientId) =>
        upsertItem(db, w.item)
          .andThen(() =>
            insertJob(db, {
              imdbId: w.item.imdbId,
              episodeKey: wantKey(w),
              release: chosen.release,
              client: d.name,
              clientId,
            }),
          )
          .andThen((job) =>
            emit(
              db,
              "job.added",
              {
                title: chosen.release.title,
                score: chosen.score,
                reasons: chosen.reasons,
              },
              job.id,
            ).map(() => job),
          ),
      ),
    );

  // Only in-flight jobs block a want; whether a finished one is still on
  // disk is the library's business (core/library.ts), not the job table's.
  const existing = (w: Want): R<Job | undefined> =>
    listJobs(db, ["downloading", "imported"], w.item.imdbId).map((jobs) => jobs.find(sameWant(w)));

  const strategy: Strategy = config.handoff.strategy;

  const refreshPlayers = (paths: string[]) =>
    settle(
      adapters.players.map((p) => p.refresh(paths)),
      log.failure,
    ).map(() => undefined);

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

  const enricherNames = adapters.enrichers.map((e) => e.name);

  const enqueueFor = (job: Job, item: MediaItem, applied: Applied[]): R<Enrichment[]> =>
    enqueue(
      db,
      { kind: "import", label: runLabel(job, item), jobId: job.id },
      enrichmentsFor(job, enricherNames, applied),
    ).map((q) => q.rows);

  // The library directory as a person names it: relative to the root's
  // parent, without the tag.
  const dirLabel = (dir: string) => {
    const root = roots().find((r) => dir === r || dir.startsWith(`${r}/`)) ?? dir;
    if (dir === root && roots().length === 1) return "whole library";
    return relative(dirname(root), dir).replace(/\s*\[imdbid-tt\d+\]/g, "");
  };

  // Which rows a request means, and the run they would go under; nothing
  // is written. Rows still pending move to this run whoever queued them
  // first (see upsertEnrichment).
  const planEnrich = (req: EnrichRequest): RA<EnrichPlan> => {
    const names = req.only ?? enricherNames;
    const unknown = names.filter((n) => !enricherNames.includes(n));
    if (unknown.length)
      return errAsync(
        fail("enrich", `unknown enricher ${unknown.join(", ")}; configured: ${enricherNames.join(", ")}`),
      );
    const mine = (rs: Enrichment[]) => rs.filter((r) => names.includes(r.enricher));
    const manual = (label: string, jobId: number | null): NewRun => ({ kind: "manual", label, jobId });
    if (req.dir !== undefined) {
      const dir = req.dir;
      if (!roots().some((r) => dir === r || dir.startsWith(`${r}/`)))
        return errAsync(fail("enrich", `${dir} is not inside a library root`));
      return backfillRows(meta, dir, names).map(({ rows, skipped }) => ({
        run: manual(dirLabel(dir), null),
        rows,
        skipped,
      }));
    }
    if (req.jobId !== undefined) {
      const id = req.jobId;
      return lift(getJob(db, id)).andThen((job) => {
        if (!job) return errAsync(fail("enrich", `no job ${id}`));
        return lift(listEnrichments(db, { jobId: id })).map((rows) => ({
          run: manual(runLabel(job, getItem(db, job.imdbId).unwrapOr(undefined)), id),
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

  // Same path as `download`, minus the prompts: nothing acceptable is a reason to
  // keep waiting, not an error; disk and client trouble are. `release` picks
  // a specific candidate (by info hash or title) instead of the top one;
  // `by` is recorded on the job.requested event.
  const grab = (w: Want, o: GrabOptions): RA<{ job: Job } | { reason: string }> =>
    grabOnce(w, o).andTee((r) => {
      if ("reason" in r) log.debug("grab.skipped", { imdb: w.item.imdbId, reason: r.reason });
    });

  const grabOnce = (w: Want, o: GrabOptions): RA<{ job: Job } | { reason: string }> =>
    existing(w).asyncAndThen((dup) => {
      const what = wantKey(w) ?? "movie";
      if (dup && !o.replace)
        return okAsync({
          reason: `${what} already ${dup.state} (job ${dup.id})`,
        });
      return search(w, o.profile).andThen((found) => {
        const { scored } = found;
        const picked = o.release === undefined ? undefined : scored.find((s) => releaseKey(s.release) === o.release);
        if (o.release !== undefined && !picked)
          return okAsync({
            reason: `${what}: release ${o.release} not offered`,
          });
        if (scored.every((s) => s.rejected)) return okAsync({ reason: `${what}: ${emptyReason(found)}` });
        return downloader(o.client)
          .andThen((d) => (picked ? okAsync(picked) : diskGate(d, scored)))
          .andThen((chosen) => add(w, chosen, o.client))
          .andThen((job) => emit(db, "job.requested", o.by, job.id).map(() => ({ job })));
      });
    });

  const grabFor: FollowDeps["grab"] = (w, f) =>
    grab(w, {
      profile: f.profile ?? undefined,
      client: f.client ?? undefined,
      by: { follow: f.id },
    });

  const followDeps: FollowDeps = {
    fresh: meta.fresh,
    episodes: meta.episodes,
    inFlight: (id) => listJobs(db, ["downloading", "imported"], id).map((jobs) => jobs.map((j) => j.episodeKey)),
    grab: grabFor,
    lib,
    config: config.follow,
  };

  // Search results carry no release dates (cinemeta's catalog omits them);
  // a movie's detail record does. One extra call, only for movies.
  const dated = (item: MediaItem): RA<MediaItem> =>
    item.kind === "movie" && item.released === undefined
      ? meta.fresh(item.imdbId, item.kind).map((fresh) => fresh ?? item)
      : okAsync(item);

  const follow = (raw: MediaItem, scope: Scope, pins: { profile?: string; client?: string } = {}): RA<Follow> =>
    dated(raw).andThen((item) =>
      lift(
        upsertItem(db, item)
          .andThen(() =>
            upsertFollow(db, {
              imdbId: item.imdbId,
              scope: scopeText(scope),
              since: scope.kind === "new" ? Temporal.Now.plainDateISO("UTC") : null,
              profile: pins.profile ?? null,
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
  const runFollowRows = (rows: Follow[]): RA<FollowResult[]> =>
    runFollows(db, followDeps, rows)
      .andTee((results) => {
        for (const r of results)
          log.debug("follow.check", {
            follow: r.follow.id,
            scope: r.follow.scope,
            state: r.follow.state,
            grabbed: r.jobs.length,
            next: r.follow.nextAt,
            note: r.notes.join("; "),
          });
      })
      .orElse((f) => (log.failure(f), okAsync([])));

  const followDue = (): RA<FollowResult[]> => lift(dueFollows(db)).andThen(runFollowRows);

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

  type Advanced = { job: Job; rows: Enrichment[] };

  // `rows` are what this import queued, for the caller to enrich; empty when
  // another arrival had already imported the job.
  const importJob = (d: Downloader, job: Job, t: Torrent): RA<Advanced> =>
    inSpan("import", { attributes: { ...jobAttributes(job), "skoop.import.strategy": strategy } }, () =>
      placeJob(d, job, t),
    );
  const placeJob = (d: Downloader, job: Job, t: Torrent): RA<Advanced> =>
    getItem(db, job.imdbId)
      .andThen((item) => (item ? ok(item) : err(fail("import", `item ${job.imdbId} missing for job ${job.id}`))))
      .asyncAndThen((item): RA<Advanced> => {
        annotate({ "skoop.title": item.title });
        const files = t.files.map((f) => join(t.downloadDir, f));
        const plan = planImport(lib, item, t.name, files);
        if (plan.moves.length === 0)
          return errAsync(
            fail("import", `nothing importable in ${t.name}: ${plan.skipped.map((s) => s.reason).join("; ")}`),
          );
        return applyPlan(strategy, plan, roots()).andThen((applied) => {
          const paths = applied.map((a) => a.dst);
          const record = () =>
            emit(db, "job.imported", { paths, skipped: plan.skipped, strategy: applied[0]?.strategy }, job.id);
          // Rows go in before the job flips: a crash in between leaves the job
          // `downloading` and the rows queued, and the re-import upserts the
          // same rows. The other order can leave an imported job nothing
          // would ever enrich.
          return lift(
            enqueueFor(job, item, applied).andThen((rows) =>
              transition(db, job.id, "downloading", "imported", paths).map((won) => ({ rows, won })),
            ),
          )
            .andThen(({ rows, won }) =>
              won
                ? record()
                    .asyncAndThen(() => refreshPlayers(paths))
                    .map(() => rows)
                : okAsync([]),
            )
            .andThen((rows) => requireJob(db, job.id).map((j) => ({ job: j, rows })));
        });
      });

  const finishJob = (d: Downloader, job: Job): RA<Job> =>
    d
      .remove(job.clientId, strategy !== "move")
      .andThen(() => transition(db, job.id, "imported", "done"))
      .andThen((won) => (won ? emit(db, "job.done", {}, job.id) : ok(undefined)))
      .andThen(() => requireJob(db, job.id));

  const step = (job: Job, t: Torrent, d: Downloader): RA<Advanced> => {
    if (job.state === "downloading" && t.downloaded)
      return importJob(d, job, t).andThen(({ job: j, rows }) =>
        (t.seeded ? finishJob(d, j) : okAsync(j)).map((done) => ({ job: done, rows })),
      );
    if (job.state === "imported" && (t.seeded || strategy === "move"))
      return finishJob(d, job).map((j) => ({ job: j, rows: [] }));
    return okAsync({ job, rows: [] });
  };

  // Hooks, engine edges and reconcile passes all land here, often at once:
  // the engine reports `downloaded` and `seeded` in the same tick. The files
  // are placed before `transition` can pick a winner, so one job advances at a
  // time, from its state as the previous arrival left it. Enrichment runs
  // after the lane is free: ffmpeg over a film would hold up every pass.
  const lane = serialize<number>();
  const advance = (job: Job, t: Torrent, d: Downloader): RA<Job> =>
    inSpan("advance", { attributes: { ...jobAttributes(job), "skoop.state.from": job.state } }, (span) =>
      lane(job.id, () => lift(requireJob(db, job.id)).andThen((fresh) => step(fresh, t, d)))
        .andThen(({ job: j, rows }) => enrich(rows).map(() => j))
        .andTee((j) => span.setAttribute("skoop.state", j.state)),
    );

  const active = () => listJobs(db, ["downloading", "imported"]);

  // The three facts a get, a follow or a season grid plans from: what aired,
  // what disk has, what is on its way.
  const facts = (item: MediaItem): RA<Facts> =>
    ResultAsync.combine([
      item.kind === "movie" ? okAsync<Episode[]>([]) : meta.episodes(item.imdbId),
      owned(lib, item),
      lift(followDeps.inFlight(item.imdbId)),
    ]).map(([episodes, have, inflight]) => ({
      episodes,
      have,
      active: inflight,
    }));

  const onHook = (clientName: string, clientId: string, event: HookEvent): RA<Job | undefined> =>
    downloader(clientName).andThen((d) =>
      active().asyncAndThen((jobs) => {
        const job = jobs.find((j) => j.client === d.name && j.clientId === clientId);
        if (!job) return okAsync(undefined);
        return emit(db, `hook.${event}`, {}, job.id)
          .asyncAndThen(() => torrentFor(d, job))
          .andThen((t) => advance(job, t, d));
      }),
    );

  // Gone after import means the client (or the user) removed it once seeded:
  // that is the job finishing, not failing. Gone while still downloading is.
  const vanished = (j: Job, reason = "torrent vanished from client"): RA<Job> => {
    const [to, type] = j.state === "imported" ? (["done", "job.done"] as const) : (["failed", "job.failed"] as const);
    return lift(
      transition(db, j.id, j.state, to)
        .andThen(() => emit(db, type, { reason }, j.id))
        .andThen(() => requireJob(db, j.id)),
    );
  };

  // A job whose client was since removed from the setup can never be advanced
  // or told to stop; it is settled the same way as a torrent gone from a client
  // that is still there. Whatever the old client holds is the user's to clear.
  const orphaned = (all: Downloader[]): RA<Job[]> =>
    active().asyncAndThen((jobs) =>
      settle(
        jobs
          .filter((j) => !all.some((d) => d.name === j.client))
          .map((j) => vanished(j, `client '${j.client}' no longer configured`)),
        log.failure,
      ),
    );

  const reconcile = (): RA<Job[]> =>
    lift(downloaders())
      .andThen((all) =>
        settle(
          [
            ...all.map((d) =>
              d.list().andThen((ts) =>
                active().asyncAndThen((jobs) =>
                  settle(
                    jobs
                      .filter((j) => j.client === d.name)
                      .map((j) => {
                        const t = ts.find((x) => x.clientId === j.clientId);
                        return t ? advance(j, t, d) : vanished(j);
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
      .andThen((jobs) =>
        lift(dueEnrichments(db))
          .andThen(enrich)
          .map(() => jobs),
      )
      .andThen((jobs) => followDue().map((grabbed) => [...jobs, ...grabbed.flatMap((r) => r.jobs)]));

  // Timer, inotify, hooks and the API all ask for a pass; two at once would
  // run the same due enrichments twice (racing ffmpeg on one file).
  const processAll = coalesce(reconcile);

  const abandon = (job: Job, deleteData: boolean): RA<Job> =>
    downloader(job.client)
      .andThen((d) => d.remove(job.clientId, deleteData))
      .orElse((f) => (f.scope === "client" ? okAsync(undefined) : errAsync(f)))
      .andThen(() =>
        transition(db, job.id, job.state, "failed")
          .andThen((won) => (won ? emit(db, "job.abandoned", { deleteData }, job.id) : ok(undefined)))
          .andThen(() => requireJob(db, job.id)),
      );

  const pause = (job: Job, paused: boolean): RA<Job> =>
    downloader(job.client)
      .andThen((d) =>
        d.pause ? d.pause(job.clientId, paused) : errAsync(fail("client", `${d.name} cannot pause from here`)),
      )
      .andThen(() => requireJob(db, job.id));

  // One job with everything the client knows about it. The torrent list is
  // read once for all jobs; the `items` row may be missing for a job whose
  // title was never cached.
  const views = (jobs: Job[]): RA<JobView[]> =>
    lift(downloaders())
      .andThen((all) =>
        settle(
          all.map((d) => d.list()),
          log.failure,
        ),
      )
      .andThen((lists) => lift(listEnrichments(db)).map((subs) => ({ lists, subs })))
      .map(({ lists, subs }) => {
        const torrents = new Map(lists.flat().map((t) => [t.clientId, t]));
        return jobs.map((job) => ({
          job,
          item: getItem(db, job.imdbId).unwrapOr(undefined),
          torrent: torrents.get(job.clientId),
          subs: subs.filter((e) => e.jobId === job.id),
        }));
      });

  // Where each configured player would open this title; players that do not
  // know it (or are down) are simply absent.
  const locate = (item: MediaItem): RA<{ player: string; url: string }[]> =>
    settle(
      adapters.players.map((p) => p.locate(item).map((url) => (url ? [{ player: p.name, url }] : []))),
      log.failure,
    ).map((lists) => lists.flat());

  // Everything skoop knows about a title, gone: torrents still seeding
  // (with their data), the library folder, and the players told. Follows
  // stay; deleting a season is not unsubscribing from the show.
  const deleteTitle = (item: MediaItem): RA<{ folder?: string; abandoned: number }> =>
    lift(listJobs(db, ["downloading", "imported"], item.imdbId))
      .andThen((jobs) => traverse(jobs, (j) => abandon(j, true)).map(() => jobs.length))
      .andThen((abandoned) =>
        folderOf(lib, item).andThen((folder) =>
          folder
            ? attemptAsync("library", rm(folder, { recursive: true, force: true }))
                .andThen(() => emit(db, "title.deleted", { folder }, undefined))
                .andThen(() => refreshPlayers([folder]))
                .map(() => ({ folder, abandoned }))
            : okAsync({ abandoned }),
        ),
      );

  // One episode's video, its sidecar subtitles and derived files, gone; a
  // pack that holds several episodes in one file is left alone (nothing here
  // is that file).
  const deleteEpisode = (item: MediaItem, key: string): RA<{ removed: string[] }> =>
    filesOf(lib, item).andThen((files) => {
      const hit = files.filter((f) => f.key === key);
      const own = hit.flatMap((f) => [f.path, ...f.sidecars.map((s) => s.path)]);
      if (own.length === 0) return errAsync(fail("library", `${item.title} ${key} is not on disk`));
      return traverse(hit, (f) => derivedOf(f.path))
        .map((sheets) => [...own, ...sheets.flat()])
        .andThen((paths) => traverse(paths, (p) => attemptAsync("library", rm(p, { force: true }))).map(() => paths))
        .andThen((paths) =>
          emit(db, "episode.deleted", { imdbId: item.imdbId, key, paths }, undefined).map(() => paths),
        )
        .andThen((paths) => refreshPlayers(paths).map(() => ({ removed: paths })));
    });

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
    candidates,
    search,
    emptyReason,
    indexers: () => activeIndexers(config, db),
    locate,
    deleteTitle,
    deleteEpisode,
    profiles,
    grab,
    views,
    diskGate,
    add,
    existing,
    facts,
    downloader,
    onHook,
    processAll,
    refreshPlayers,
    players: adapters.players.map((p) => p.name),
    enrich,
    planEnrich,
    queueEnrich,
    claimed: (id: number) => claimed.has(id),
    inFlight: (): InFlight => running,
    watchEnrich,
    enrichers: adapters.enrichers,
    follow,
    dated,
    previewFollow: previewFollowNow,
    runFollows: runFollowRows,
    abandon,
    pause,
    profileFor,
    lib,
  };
};
