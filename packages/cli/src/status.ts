import { basename, dirname, relative } from "node:path";
import {
  daemonClient,
  type Enrichment,
  err,
  errAsync,
  fail,
  gb,
  effectiveLibrary,
  fromSafe,
  getJob,
  isStale,
  type Job,
  type JobView,
  lift,
  listEvents,
  listEnrichments,
  listFollows,
  listJobs,
  listRuns,
  ok,
  parseRelease,
  paths,
  type R,
  type RA,
  RunView,
  runViews,
  subtitleProviders,
} from "@skoop/core";
import * as v from "valibot";
import { progressLine } from "./enrich";
import { claimHint } from "./claim";
import { type Command, type Ctx, EXIT, pipelineOf, print, usage } from "./main";
import { describeHealth, health, lingerHint } from "./service";
import { ago, c, imdb, local, mark, section, titled } from "./style";

type Row = JobView;

const mbs = (bps: number | undefined) => (bps ? `${(bps / 1e6).toFixed(1)} MB/s` : "");
// "Quiet Signal S03E05", "Quiet Signal S04 (pack)", "Harbor Lights (2017)"
const what = ({ job, item }: Row) => {
  const title = item ? (item.kind === "movie" ? titled(item) : item.title) : job.imdbId;
  const key = job.episodeKey ? ` ${job.episodeKey}${/E\d/.test(job.episodeKey) ? "" : " (pack)"}` : "";
  return `${title}${key}`;
};

// The release's quality words, in the order a human would say them.
const quality = (job: Job) => {
  const p = parseRelease(job.release.title);
  const tags = job.release.title.match(/\b(amzn|hmax|max|nf|atvp|dsnp|bluray|web-?dl|webrip|remux|hdtv)\b/i)?.[0];
  return [
    p.resolution,
    tags?.toUpperCase(),
    p.hdr !== "sdr" ? p.hdr.toUpperCase() : undefined,
    p.codec,
    p.audio.length ? p.audio.join("+") : undefined,
  ]
    .filter(Boolean)
    .join(" ");
};

// One glyph and 18 plain characters: padding happens before colour so the
// escape codes cannot skew the column.
const cell = (glyph: string, text: string) => `${glyph} ${text.padEnd(18)}`;

const progress = ({ job, torrent }: Row, seedRatio: number) => {
  if (job.state === "downloading")
    return torrent
      ? cell(c.cyan("↓"), `${String(Math.round(torrent.progress * 100)).padStart(3)}%  ${mbs(torrent.rateDown)}`)
      : cell(c.red("?"), "not in client");
  if (job.state === "imported")
    return cell(c.green("↑"), torrent ? `seeding ${torrent.ratio.toFixed(2)}/${seedRatio}` : "imported");
  return cell(job.state === "done" ? mark.ok : mark.fail, `${job.state.padEnd(6)} ${ago(job.updatedAt)}`);
};

// One glyph per enricher across a job's files: all settled → ✓, anything
// still pending → n/m, given up → ✗.
export const subsSummary = (subs: Enrichment[]) => {
  if (subs.length === 0) return "";
  const settled = subs.filter((e) => e.state === "done" || e.state === "skipped").length;
  if (settled === subs.length) return `subs ${mark.ok}`;
  if (subs.some((e) => e.state === "pending")) return `subs ${settled}/${subs.length}${c.dim("…")}`;
  return `subs ${mark.fail}`;
};

const header = (subs: boolean) =>
  `${"id".padStart(4)}  ${"state".padEnd(20)}  ${"title".padEnd(36)} quality · size${subs ? " · subs" : ""}`;

const line = (r: Row, seedRatio: number, root: string) => {
  const bytes = r.torrent?.sizeBytes ?? r.job.release.sizeBytes;
  const size = bytes ? gb(bytes) : "";
  const tail = [quality(r.job), size, subsSummary(r.subs)].filter(Boolean).join(" · ");
  const head = `${String(r.job.id).padStart(4)}  ${progress(r, seedRatio)}  ${c.bold(what(r).padEnd(36))} ${c.dim(tail)}`;
  const path = r.job.paths[0];
  return path && r.job.state !== "done"
    ? `${head}\n      ${c.dim("→")} ${relative(dirname(root), dirname(path))}/`
    : head;
};

const rows = (ctx: Ctx, jobs: Job[]): RA<Row[]> => pipelineOf(ctx).views(jobs);

const table = (ctx: Ctx, title: string, rs: Row[], seedRatio: number, root: string, empty?: string) =>
  rs.length
    ? section(title, [
        c.dim(header(subtitleProviders(ctx.config.enrich.subtitles).length > 0)),
        ...rs.map((r) => line(r, seedRatio, root)),
      ])
    : empty
      ? section(title, [c.dim(empty)])
      : [];

// Enrichment runs with something still to do. The daemon knows which rows
// it is on and how far; without it the rows alone say what is queued.
const processing = (ctx: Ctx, up: boolean): RA<RunView[]> => {
  const fromDb = () => {
    const pl = pipelineOf(ctx);
    const essential = new Set(pl.enrichers.filter((e) => e.essential).map((e) => e.name));
    return lift(
      listRuns(ctx.db).andThen((runs) =>
        listEnrichments(ctx.db).map((all) => runViews(runs, all, pl.inFlight(), essential)),
      ),
    );
  };
  const listen = ctx.config.daemon.listen;
  const remote = daemonClient("status", listen, paths.cliSecret, `daemon at ${listen} not reachable`)
    .call("/api/status", v.object({ runs: v.array(RunView) }))
    .map((s) => s.runs);
  return (up ? remote.orElse(fromDb) : fromDb()).map((runs) => runs.filter((r) => r.pending > 0));
};

const runLine = (r: RunView) =>
  `${mark.ask} ${r.label}  ${c.dim(`${r.kind} · ${progressLine(r)}${r.waiting ? ` · ${r.waiting} retrying later` : ""}${r.failed ? c.red(` · ${r.failed} failed`) : ""}`)}`;

const libraryRoot = (ctx: Ctx) => effectiveLibrary(ctx.config, ctx.db).unwrapOr(ctx.config.library).shows;

const newestFirst = (rs: Row[]) => rs.toSorted((a, b) => Temporal.Instant.compare(b.job.updatedAt, a.job.updatedAt));

const overview = (ctx: Ctx): RA<{ value: unknown; text: string }> =>
  lift(listJobs(ctx.db, ["downloading", "imported", "done", "failed"]))
    .andThen((jobs) => rows(ctx, jobs))
    .andThen((rs) => health(ctx).map((h) => ({ rs, h })))
    .andThen((x) => processing(ctx, x.h !== undefined).map((runs) => ({ ...x, runs })))
    .andThen((x) => claimHint(ctx).map((claim) => ({ ...x, claim })))
    .andThen((x) => lingerHint().map((linger) => ({ ...x, linger })))
    .map(({ rs, h, runs, claim, linger }) => {
      const active = rs.filter((r) => r.job.state === "downloading" || r.job.state === "imported");
      // Newest first: what just happened is the question being asked.
      const finished = newestFirst(rs.filter((r) => r.job.state === "done" || r.job.state === "failed"));
      const seedRatio = ctx.config.handoff.seed_ratio;
      const root = libraryRoot(ctx);
      const follows = listFollows(ctx.db, { state: "active" }).unwrapOr([]);
      const today = Temporal.Now.plainDateISO("UTC");
      const waiting = follows.filter(
        (f) => f.releasableAt !== null && Temporal.PlainDate.compare(f.releasableAt, today) > 0,
      ).length;
      const stale = follows.filter((f) => isStale(f, ctx.config.follow.stale_days, Temporal.Now.instant())).length;
      const following = follows.length
        ? `following ${follows.length}${waiting ? ` · ${waiting} waiting for release` : ""}${stale ? c.yellow(` · ${stale} stale`) : ""}  ${c.dim("skoop follow ls")}`
        : undefined;
      return {
        value: {
          daemon: h ?? null,
          follows,
          jobs: rs.map(({ job, torrent, subs }) => ({ ...job, torrent, subs })),
          runs,
        },
        text: [
          describeHealth(h, ctx.config.daemon.listen).split("\n")[0] ?? "",
          ...(linger ? [`  ${c.yellow("!")} ${linger}`] : []),
          ...(claim ? [claim] : []),
          ...(following ? [following] : []),
          "",
          ...table(ctx, "active", active, seedRatio, root, "  nothing in flight"),
          "",
          ...(runs.length ? [...section("processing", runs.map(runLine)), ""] : []),
          ...table(ctx, "recent", finished.slice(0, 5), seedRatio, root),
          ...(finished.length <= 5 ? [] : [c.dim(`  … ${finished.length - 5} more: skoop download ls`)]),
        ].join("\n"),
      };
    });

export const jobList = (ctx: Ctx): RA<number> =>
  lift(listJobs(ctx.db))
    .andThen((jobs) => rows(ctx, jobs))
    .map((rs) => {
      const all = newestFirst(rs);
      print(
        ctx.json,
        all.map(({ job, torrent, subs }) => ({ ...job, torrent, subs })),
        () =>
          table(
            ctx,
            "downloads",
            all,
            ctx.config.handoff.seed_ratio,
            libraryRoot(ctx),
            "  nothing downloaded yet",
          ).join("\n"),
      );
      return EXIT.ok;
    });

const show = (ctx: Ctx): RA<number> =>
  overview(ctx).map(({ value, text }) => {
    print(ctx.json, value, () => text);
    return EXIT.ok;
  });

// Redraw in place every few seconds until Ctrl-C; the fetch is the same as a
// one-shot, so a slow client just delays the next frame.
const watch = (ctx: Ctx, everyMs: number): RA<number> =>
  fromSafe(
    new Promise<number>((resolve) => {
      const frame = () =>
        overview(ctx).match(
          ({ text }) => process.stdout.write(`\x1b[2J\x1b[H${text}\n`),
          (f) => process.stdout.write(`\x1b[2J\x1b[H${f.scope}: ${f.message}\n`),
        );
      void frame();
      const timer = setInterval(() => void frame(), everyMs);
      const stop = () => {
        clearInterval(timer);
        resolve(EXIT.ok);
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    }),
  );

export const jobDetail = (ctx: Ctx, id: number): RA<number> =>
  lift(getJob(ctx.db, id).andThen((job): R<Job> => (job ? ok(job) : err(fail("downloads", `no download ${id}`)))))
    .andThen((job) => rows(ctx, [job]).map((rs) => rs[0]))
    .andThen((r) =>
      r
        ? lift(listEvents(ctx.db, r.job.id)).map((events) => ({ r, events }))
        : errAsync(fail("downloads", `no download ${id}`)),
    )
    .map(({ r, events }) => {
      const { job, item, torrent, subs } = r;
      print(ctx.json, { ...job, item, torrent, subs, events }, () =>
        [
          `${c.bold(what(r))}  ${c.dim(`· ${imdb(job.imdbId)}`)}`,
          `  state     ${job.state}  ${c.dim(ago(job.updatedAt))}${torrent ? `  ${Math.round(torrent.progress * 100)}% · ratio ${torrent.ratio.toFixed(2)}${torrent.rateDown ? ` · ${mbs(torrent.rateDown)}` : ""}` : ""}`,
          `  release   ${job.release.title}`,
          `  quality   ${quality(job) || c.dim("unparsed")}${job.release.sizeBytes ? ` · ${gb(job.release.sizeBytes)}` : ""}`,
          `  client    ${job.client} ${c.dim(`#${job.clientId}`)}${torrent ? "" : c.dim("  (not in client)")}`,
          ...(job.paths.length
            ? [
                `  library   ${job.paths.map((p) => basename(p)).join(", ")}`,
                `            ${c.dim(dirname(job.paths[0] ?? ""))}`,
              ]
            : []),
          ...(subs.length
            ? [
                "",
                ...section(
                  "enrichment",
                  subs.map(
                    (e) =>
                      `  ${e.state.padEnd(8)} ${e.enricher.padEnd(10)} ${basename(e.path)}${e.lastError ? c.dim(`  ${e.lastError}`) : ""}${e.state === "pending" ? c.dim(`  next ${local(e.nextAt)}`) : ""}`,
                  ),
                ),
              ]
            : []),
          "",
          ...section(
            "events",
            events.map(
              (e) =>
                `  ${local(e.ts)}  ${e.type.padEnd(14)} ${c.dim(Object.keys(e.payload).length ? JSON.stringify(e.payload).slice(0, 100) : "")}`,
            ),
          ),
        ].join("\n"),
      );
      return EXIT.ok;
    });

export const status: Command = {
  name: "status",
  summary: "daemon health, downloads in flight with live progress, recent results",
  options: {
    watch: { type: "boolean", short: "w", default: false, description: "redraw in place until Ctrl-C" },
  },
  examples: ["skoop status", "skoop status -w", "skoop status --json"],
  run: (ctx) => {
    if (ctx.positionals.length)
      return errAsync(usage("status takes no arguments; for one download: skoop download show <id>"));
    if (ctx.flags.watch !== true) return show(ctx);
    if (ctx.json) return errAsync(usage("--watch and --json do not mix"));
    return watch(ctx, 2000);
  },
};
