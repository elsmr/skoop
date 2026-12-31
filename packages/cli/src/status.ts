import { basename, dirname, relative } from "node:path";
import { type Enrichment, type Download, type Event, RunView } from "@skoop/contract";
import {
  daemonClient,
  gb,
  allRoots,
  effectiveLibrary,
  rootOf,
  getDownload,
  isStale,
  type DownloadView,
  listEvents,
  listEnrichments,
  listFollows,
  listDownloads,
  listRuns,
  parseRelease,
  localUrl,
  paths,
  runViews,
  subtitleProviders,
} from "@skoop/core";
import * as v from "valibot";
import { progressLine } from "./enrich";
import { claimHint } from "./claim";
import { type Command, type Ctx, EXIT, pipelineOf, print, usage } from "./main";
import { describeHealth, health, lingerHint } from "./service";
import { ago, c, imdb, local, mark, section, titled } from "./style";
import { err, errAsync, fail, fromSafe, lift, ok, type R, type RA } from "@skoop/std/result";

type Row = DownloadView;

const mbs = (bps: number | undefined) => (bps ? `${(bps / 1e6).toFixed(1)} MB/s` : "");
// "Quiet Signal S03E05", "Quiet Signal S04 (pack)", "Harbor Lights (2017)"
const what = ({ download, item }: Row) => {
  const title = item ? (item.kind === "movie" ? titled(item) : item.title) : download.imdbId;
  const key = download.episodeKey ? ` ${download.episodeKey}${/E\d/.test(download.episodeKey) ? "" : " (pack)"}` : "";
  return `${title}${key}`;
};

// The release's quality words, in the order a human would say them.
const quality = (download: Download) => {
  const p = parseRelease(download.release.title);
  const tags = download.release.title.match(/\b(amzn|hmax|max|nf|atvp|dsnp|bluray|web-?dl|webrip|remux|hdtv)\b/i)?.[0];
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

const progress = ({ download, torrent }: Row, seedRatio: number) => {
  if (download.state === "downloading")
    return torrent
      ? cell(c.cyan("↓"), `${String(Math.round(torrent.progress * 100)).padStart(3)}%  ${mbs(torrent.rateDown)}`)
      : cell(c.red("?"), "not in client");
  if (download.state === "imported")
    return cell(c.green("↑"), torrent ? `seeding ${torrent.ratio.toFixed(2)}/${seedRatio}` : "imported");
  return cell(
    download.state === "done" ? mark.ok : mark.fail,
    `${download.state.padEnd(6)} ${ago(download.updatedAt)}`,
  );
};

// The subtitles enricher across a download's files: all settled → ✓, anything
// still pending → n/m, given up → ✗. Other enrichers (timing among them) say
// nothing about whether subtitles were fetched.
export const subsSummary = (rows: Enrichment[]) => {
  const subs = rows.filter((e) => e.enricher === "subtitles");
  if (subs.length === 0) return "";
  const settled = subs.filter((e) => e.state === "done" || e.state === "skipped").length;
  if (settled === subs.length) return `subs ${mark.ok}`;
  if (subs.some((e) => e.state === "pending")) return `subs ${settled}/${subs.length}${c.dim("…")}`;
  return `subs ${mark.fail}`;
};

const header = (subs: boolean) =>
  `${"id".padStart(4)}  ${"state".padEnd(20)}  ${"title".padEnd(36)} quality · size${subs ? " · subs" : ""}`;

const line = (r: Row, seedRatio: number, roots: string[]) => {
  const bytes = r.torrent?.sizeBytes ?? r.download.release.sizeBytes;
  const size = bytes ? gb(bytes) : "";
  const tail = [quality(r.download), size, subsSummary(r.subs)].filter(Boolean).join(" · ");
  const head = `${String(r.download.id).padStart(4)}  ${progress(r, seedRatio)}  ${c.bold(what(r).padEnd(36))} ${c.dim(tail)}`;
  const path = r.download.paths[0];
  const root = path && rootOf(roots, path);
  return path && r.download.state !== "done"
    ? `${head}\n      ${c.dim("→")} ${root ? relative(dirname(root), dirname(path)) : dirname(path)}/`
    : head;
};

const rows = (ctx: Ctx, downloads: Download[]): RA<Row[]> => pipelineOf(ctx).views(downloads);

const table = (ctx: Ctx, title: string, rs: Row[], seedRatio: number, roots: string[], empty?: string) =>
  rs.length
    ? section(title, [
        c.dim(header(subtitleProviders(ctx.config.enrich.subtitles).length > 0)),
        ...rs.map((r) => line(r, seedRatio, roots)),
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
  const remote = daemonClient("status", localUrl(listen), paths.cliSecret, `daemon at ${listen} not reachable`)
    .call("/api/status", v.object({ runs: v.array(RunView) }))
    .map((s) => s.runs);
  return (up ? remote.orElse(fromDb) : fromDb()).map((runs) => runs.filter((r) => r.pending > 0));
};

const runLine = (r: RunView) =>
  `${mark.ask} ${r.label}  ${c.dim(`${r.kind} · ${progressLine(r)}${r.waiting ? ` · ${r.waiting} retrying later` : ""}${r.failed ? c.red(` · ${r.failed} failed`) : ""}`)}`;

const libraryRoots = (ctx: Ctx) => allRoots(effectiveLibrary(ctx.config, ctx.db).unwrapOr(ctx.config.library));

const newestFirst = (rs: Row[]) =>
  rs.toSorted((a, b) => Temporal.Instant.compare(b.download.updatedAt, a.download.updatedAt));

const overview = (ctx: Ctx): RA<{ value: unknown; text: string }> =>
  lift(listDownloads(ctx.db, ["downloading", "imported", "done", "failed"]))
    .andThen((downloads) => rows(ctx, downloads))
    .andThen((rs) => health(ctx).map((h) => ({ rs, h })))
    .andThen((x) => processing(ctx, x.h !== undefined).map((runs) => ({ ...x, runs })))
    .andThen((x) => claimHint(ctx).map((claim) => ({ ...x, claim })))
    .andThen((x) => lingerHint().map((linger) => ({ ...x, linger })))
    .map(({ rs, h, runs, claim, linger }) => {
      const active = rs.filter((r) => r.download.state === "downloading" || r.download.state === "imported");
      // Newest first: what just happened is the question being asked.
      const finished = newestFirst(rs.filter((r) => r.download.state === "done" || r.download.state === "failed"));
      const seedRatio = ctx.config.handoff.seed_ratio;
      const roots = libraryRoots(ctx);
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
          downloads: rs.map(({ download, torrent, subs }) => ({ ...download, torrent, subs })),
          runs,
        },
        text: [
          describeHealth(h, ctx.config.daemon.listen).split("\n")[0] ?? "",
          ...(linger ? [`  ${c.yellow("!")} ${linger}`] : []),
          ...(claim ? [claim] : []),
          ...(following ? [following] : []),
          "",
          ...table(ctx, "active", active, seedRatio, roots, "  nothing in flight"),
          "",
          ...(runs.length ? [...section("processing", runs.map(runLine)), ""] : []),
          ...table(ctx, "recent", finished.slice(0, 5), seedRatio, roots),
          ...(finished.length <= 5 ? [] : [c.dim(`  … ${finished.length - 5} more: skoop download ls`)]),
        ].join("\n"),
      };
    });

export const downloadList = (ctx: Ctx): RA<number> =>
  lift(listDownloads(ctx.db))
    .andThen((downloads) => rows(ctx, downloads))
    .map((rs) => {
      const all = newestFirst(rs);
      print(
        ctx.json,
        all.map(({ download, torrent, subs }) => ({ ...download, torrent, subs })),
        () =>
          table(
            ctx,
            "downloads",
            all,
            ctx.config.handoff.seed_ratio,
            libraryRoots(ctx),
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
      void fromSafe(frame());
      const timer = setInterval(() => void fromSafe(frame()), everyMs);
      const stop = () => {
        clearInterval(timer);
        resolve(EXIT.ok);
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    }),
  );

// What a person acts on reads as words; the rest is its payload.
export const eventText = ({ type, payload: p }: Event): string => {
  if (type === "download.stuck") return `no new data for ${String(p.minutes)} min`;
  if (type === "download.swapped") return `swapped for download ${String(p.to)}: ${String(p.reason)}`;
  return Object.keys(p).length ? JSON.stringify(p).slice(0, 100) : "";
};

export const downloadDetail = (ctx: Ctx, id: number): RA<number> =>
  lift(
    getDownload(ctx.db, id).andThen((download): R<Download> =>
      download ? ok(download) : err(fail("downloads", `no download ${id}`)),
    ),
  )
    .andThen((download) => rows(ctx, [download]).map((rs) => rs[0]))
    .andThen((r) =>
      r
        ? lift(listEvents(ctx.db, r.download.id)).map((events) => ({ r, events }))
        : errAsync(fail("downloads", `no download ${id}`)),
    )
    .map(({ r, events }) => {
      const { download, item, torrent, subs } = r;
      print(ctx.json, { ...download, item, torrent, subs, events }, () =>
        [
          `${c.bold(what(r))}  ${c.dim(`· ${imdb(download.imdbId)}`)}`,
          `  state     ${download.state}  ${c.dim(ago(download.updatedAt))}${torrent ? `  ${Math.round(torrent.progress * 100)}% · ratio ${torrent.ratio.toFixed(2)}${torrent.rateDown ? ` · ${mbs(torrent.rateDown)}` : ""}` : ""}`,
          `  release   ${download.release.title}`,
          `  quality   ${quality(download) || c.dim("unparsed")}${download.release.sizeBytes ? ` · ${gb(download.release.sizeBytes)}` : ""}`,
          `  client    ${download.client} ${c.dim(`#${download.clientId}`)}${torrent ? "" : c.dim("  (not in client)")}`,
          ...(download.paths.length
            ? [
                `  library   ${download.paths.map((p) => basename(p)).join(", ")}`,
                `            ${c.dim(dirname(download.paths[0] ?? ""))}`,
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
            events.map((e) => `  ${local(e.ts)}  ${e.type.padEnd(14)} ${c.dim(eventText(e))}`),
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
