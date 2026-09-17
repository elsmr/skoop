import { basename, extname, relative, resolve } from "node:path";
import {
  type EnrichHooks,
  enqueue,
  type Enrichment,
  err,
  errAsync,
  fail,
  getJob,
  type ImdbId,
  imdbTag,
  lift,
  listEnrichments,
  type NewEnrichment,
  okAsync,
  type R,
  type RA,
  traverse,
  VIDEO_EXT,
  walk,
} from "@skoop/core";
import { type Command, type Ctx, EXIT, pipelineOf, print, usage } from "./main";
import { c, mark } from "./style";

const isVideo = (f: string) => VIDEO_EXT.has(extname(f).slice(1).toLowerCase());

// The `[imdbid-tt…]` tag sits on the title folder; anything under it inherits.
const tagIn = (path: string): ImdbId | undefined =>
  path
    .split("/")
    .map(imdbTag)
    .find((t): t is ImdbId => t !== undefined);

const inLibrary = (ctx: Ctx, dir: string) =>
  [ctx.config.library.movies, ctx.config.library.shows].some((r) => dir === r || dir.startsWith(`${r}/`));

// Library files have no torrent behind them: the file is its own release
// name, so matching leans on the hash and the IMDb id.
const backfill = (ctx: Ctx, dir: string, enrichers: string[]): RA<NewEnrichment[]> => {
  const pl = pipelineOf(ctx);
  return walk(dir)
    .map((files) => files.filter(isVideo).filter((f) => !/\/featurettes\//.test(f)))
    .andThen((videos) =>
      traverse(videos, (path) => {
        const imdbId = tagIn(path);
        if (!imdbId) {
          console.error(`  ${mark.skip} no [imdbid-…] tag above ${relative(dir, path)}; run organize first`);
          return okAsync([]);
        }
        return pl.meta.get(imdbId).map((item): NewEnrichment[] => {
          if (!item) {
            console.error(`  ${mark.skip} ${imdbId} unknown to metadata; skipping ${relative(dir, path)}`);
            return [];
          }
          return enrichers.map((enricher) => ({
            jobId: null,
            enricher,
            path,
            originalName: basename(path),
            releaseName: basename(path, extname(path)),
            imdbId,
            episodeKey: null,
          }));
        });
      }),
    )
    .map((lists) => lists.flat());
};

const forJob = (ctx: Ctx, id: number): R<Enrichment[]> =>
  getJob(ctx.db, id).andThen((job) =>
    job ? listEnrichments(ctx.db, { jobId: job.id }) : err(fail("enrich", `no job ${id}`)),
  );

type Shown = Pick<Enrichment, "enricher" | "path" | "state" | "lastError">;
const row = (e: Shown) =>
  `${e.state === "done" ? mark.ok : e.state === "failed" ? mark.fail : e.state === "skipped" ? mark.same : mark.ask} ${e.enricher.padEnd(10)} ${basename(e.path)}${e.lastError ? c.dim(`  ${e.lastError}`) : ""}`;

const count = (rows: Enrichment[], state: Enrichment["state"]) => rows.filter((e) => e.state === state).length;

// Rows were printed as they settled; the text summary is the tally.
const report = (ctx: Ctx, after: Enrichment[]) =>
  print(ctx.json, after, () =>
    after.length
      ? `${count(after, "done")} done · ${count(after, "skipped")} already there · ${count(after, "pending")} pending · ${count(after, "failed")} failed`
      : "nothing to enrich",
  );

// A backfill can run for hours: each row as it settles, and the running
// row's progress in place on a terminal.
const live = (ctx: Ctx): EnrichHooks => {
  if (ctx.json) return {};
  const tty = Boolean(process.stderr.isTTY);
  const clear = () => tty && process.stderr.write("\r\x1b[K");
  return {
    onRow: (e) => {
      clear();
      console.log(row(e));
    },
    onProgress: (e, ratio) => {
      if (tty)
        process.stderr.write(
          `\r\x1b[K  ${mark.ask} ${e.enricher.padEnd(10)} ${basename(e.path)}  ${Math.round(ratio * 100)}%`,
        );
    },
  };
};

export const enrich: Command = {
  name: "enrich",
  summary: "fetch subtitles, seek previews and keyframe indexes for imported media, now",
  description:
    "Without arguments, runs every pending enrichment immediately instead of waiting for its backoff. With a job id, runs that job's rows; with a directory inside the library, queues every tagged video under it (backfill) and runs them. --force re-queues rows that were already done, skipped or given up on.",
  args: "[job-id | dir]",
  options: {
    force: { type: "boolean", default: false, description: "re-queue finished rows too" },
    only: { type: "string", description: "run one enricher (subtitles, trickplay, keyframes), not all" },
    "dry-run": { type: "boolean", short: "n", default: false, description: "list what would run, run nothing" },
  },
  examples: [
    "skoop enrich",
    "skoop enrich 12",
    "skoop enrich /srv/media/Movies --dry-run",
    "skoop enrich /srv/media/Series/Saltmarsh --force",
    "skoop enrich /srv/media --only keyframes",
  ],
  run: (ctx) => {
    const pl = pipelineOf(ctx);
    const all = pl.enrichers.map((e) => e.name);
    if (all.length === 0)
      return errAsync(
        usage(
          "no enricher configured: set enrich.subtitles.languages and a provider key, or enrich.trickplay.enabled",
          EXIT.failure,
        ),
      );
    const only = typeof ctx.flags.only === "string" ? ctx.flags.only : undefined;
    if (only !== undefined && !all.includes(only))
      return errAsync(usage(`--only ${only}: configured enrichers are ${all.join(", ")}`));
    const names = only === undefined ? all : [only];
    const wanted = (rs: Enrichment[]) => rs.filter((r) => names.includes(r.enricher));
    const [arg] = ctx.positionals;
    const force = ctx.flags.force === true;
    const dry = ctx.flags["dry-run"] === true;
    const pending = (rs: Enrichment[]) => rs.filter((r) => r.state === "pending");
    // A dry run leaves the queue as it found it, so it lists what enqueue
    // would leave pending rather than enqueueing.
    const preview = (news: NewEnrichment[]): RA<Shown[]> =>
      lift(listEnrichments(ctx.db)).map((have) =>
        news.flatMap((n) => {
          const h = have.find((x) => x.enricher === n.enricher && x.path === n.path);
          return !h || h.state === "pending" || force ? [{ ...n, state: "pending" as const, lastError: null }] : [];
        }),
      );
    const queue = (news: NewEnrichment[]): RA<Enrichment[]> => lift(enqueue(ctx.db, news, force)).map(pending);

    // `add` is what happens to rows that are new or being forced; `have`
    // to rows already in the queue.
    const rows = <T>(add: (news: NewEnrichment[]) => RA<T[]>, have: (rs: Enrichment[]) => T[]): RA<T[]> => {
      if (arg === undefined)
        return lift(listEnrichments(ctx.db, { state: "pending" }))
          .map(wanted)
          .map(have);
      if (/^\d+$/.test(arg))
        return lift(forJob(ctx, Number(arg)))
          .map(wanted)
          .andThen((rs) => (force ? add(rs) : okAsync(have(pending(rs)))));
      const dir = resolve(arg);
      if (!inLibrary(ctx, dir)) return errAsync(usage(`${dir} is not inside a library root`));
      return backfill(ctx, dir, names).andThen(add);
    };

    if (dry)
      return rows(preview, pending).map((rs) => {
        print(ctx.json, rs, () => (rs.length ? rs.map(row).join("\n") : "nothing to enrich"));
        return EXIT.ok;
      });
    return rows(queue, pending).andThen((rs) =>
      pl.enrich(rs, live(ctx)).map((after) => {
        report(ctx, after);
        return EXIT.ok;
      }),
    );
  },
};
