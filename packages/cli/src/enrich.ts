import { basename, resolve } from "node:path";
import { type Enrichment, parseJsonWith, RunView, Skipped } from "@skoop/contract";
import {
  daemonClient,
  daemonReason,
  type EnrichHooks,
  type EnrichRequest,
  foldersOf,
  isDaemonError,
  listEnrichments,
  listRuns,
  localUrl,
  paths,
  runViews,
} from "@skoop/core";
import * as v from "valibot";
import { resolveTitle } from "./title";
import { type Command, type Ctx, EXIT, pipelineOf, print, usage } from "./main";
import { c, mark } from "./style";
import { attemptAsync, errAsync, fail, lift, okAsync, type RA } from "@skoop/std/result";

type Shown = Pick<Enrichment, "enricher" | "path" | "state" | "lastError">;
const row = (e: Shown) =>
  `${e.state === "done" ? mark.ok : e.state === "failed" ? mark.fail : e.state === "skipped" ? mark.same : mark.ask} ${e.enricher.padEnd(10)} ${basename(e.path)}${e.lastError ? c.dim(`  ${e.lastError}`) : ""}`;

const left = (s: number) =>
  s < 90 ? `${Math.round(s)}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`;

// "42/340 12% · ~1h · keyframes Tidewater.mkv 63%": the run, on one line.
export const progressLine = (r: RunView) => {
  const settled = r.done + r.failed;
  const on = r.running.map(
    (x) => `${x.enricher} ${x.name}${x.ratio === undefined ? "" : ` ${Math.round(x.ratio * 100)}%`}`,
  );
  return [
    `${settled}/${r.total} ${Math.round((settled / r.total) * 100)}%`,
    r.etaMs === undefined ? "" : `~${left(r.etaMs / 1000)}`,
    ...on,
  ]
    .filter(Boolean)
    .join(" · ");
};

// Rows were printed as they settled (or not, through the daemon); the
// summary is the tally, and the failures by name.
export const report = (r: RunView) =>
  [
    ...r.failures.map((f) => `${mark.fail} ${f.enricher.padEnd(10)} ${f.name}${f.error ? c.dim(`  ${f.error}`) : ""}`),
    `${r.done} done · ${r.failed} failed${r.waiting ? ` · ${r.waiting} retrying later` : ""}${r.pending ? ` · ${r.pending} still queued` : ""}`,
  ].join("\n");

// oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- isTTY is undefined off a terminal, whatever its type says
const tty = Boolean(process.stderr.isTTY);
const status = (line: string) => tty && process.stderr.write(`\r\x1b[K  ${line}`);
const clearStatus = () => tty && process.stderr.write("\r\x1b[K");

// A dry run leaves the queue as it found it: it lists what enqueue would
// leave pending rather than enqueueing.
const preview = (ctx: Ctx, req: EnrichRequest): RA<number> =>
  pipelineOf(ctx)
    .planEnrich(req)
    .andThen(({ rows, skipped }) =>
      lift(listEnrichments(ctx.db)).map((have) => {
        for (const s of skipped) console.error(`  ${mark.skip} ${s.path}: ${s.reason}`);
        const shown: Shown[] = rows.flatMap((n) => {
          const h = have.find((x) => x.enricher === n.enricher && x.path === n.path);
          return !h || h.state === "pending" || req.force ? [{ ...n, state: "pending" as const, lastError: null }] : [];
        });
        print(ctx.json, shown, () => (shown.length ? shown.map(row).join("\n") : "nothing to enrich"));
        return EXIT.ok;
      }),
    );

const Enriched = v.object({ run: v.optional(RunView), queued: v.number(), skipped: v.array(Skipped) });
const Runs = v.object({ runs: v.array(RunView) });

// The daemon runs the rows; this process watches the run over its event
// stream until nothing is left pending. Anything but the daemon answering
// is a reason to do the work here instead.
const viaDaemon = (ctx: Ctx, req: EnrichRequest): RA<number> => {
  const listen = ctx.config.daemon.listen;
  const { call, stream } = daemonClient(
    "enrich",
    localUrl(listen),
    paths.cliSecret,
    `daemon at ${listen} not reachable`,
  );
  return call("/api/enrich", Enriched, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  }).andThen(({ run, skipped }) => {
    for (const s of skipped) console.error(`  ${mark.skip} ${s.path}: ${s.reason}`);
    if (!run) {
      print(ctx.json, { run: null }, () => "nothing to enrich");
      return okAsync(EXIT.ok);
    }
    if (ctx.verbose) console.error(`  run ${run.id} handed to the daemon`);
    return (
      stream("/events")
        .andThen((res) => follow(res, run))
        // The run is the daemon's now: losing sight of it is neither the caller's
        // mistake nor a reason to run the same rows here as well.
        .mapErr((f) => fail("daemon", `run ${run.id} carries on there, but following it failed: ${f.message}`))
        .map((last) => {
          clearStatus();
          print(ctx.json, last, () => report(last));
          return EXIT.ok;
        })
    );
  });
};

// Snapshots arrive as `status` events; the run's line is redrawn on each
// until the run has nothing pending.
const follow = (res: Response, first: RunView): RA<RunView> => {
  if (!res.ok || !res.body || !res.headers.get("content-type")?.startsWith("text/event-stream"))
    return attemptAsync("enrich", res.text()).andThen((body) =>
      errAsync(fail("enrich", `HTTP ${res.status} at /events: ${daemonReason(body)}`)),
    );
  status(progressLine(first));
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const read = async (): Promise<RunView> => {
    const chunks: string[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return first;
      chunks.push(value);
      const text = chunks.join("");
      const events = text.split("\n\n");
      chunks.splice(0, chunks.length, events.pop() ?? "");
      for (const ev of events) {
        if (!ev.includes("event: status")) continue;
        const data = ev
          .split("\n")
          .filter((l) => l.startsWith("data: "))
          .map((l) => l.slice(6))
          .join("");
        const r = parseJsonWith("enrich", Runs, data)
          .unwrapOr({ runs: [] })
          .runs.find((x) => x.id === first.id);
        if (!r) continue;
        status(progressLine(r));
        if (r.pending === 0) {
          void reader.cancel().catch(() => {});
          return r;
        }
      }
    }
  };
  return attemptAsync("enrich", read());
};

// No daemon: the rows run here, each printed as it settles, the run's line
// underneath.
const inProcess = (ctx: Ctx, req: EnrichRequest): RA<number> => {
  const pl = pipelineOf(ctx);
  const essential = new Set(pl.enrichers.filter((e) => e.essential).map((e) => e.name));
  const view = (id: number) =>
    listRuns(ctx.db)
      .andThen((runs) => listEnrichments(ctx.db).map((rows) => runViews(runs, rows, pl.inFlight(), essential)))
      .map((views) => views.find((r) => r.id === id));
  return pl.queueEnrich(req).andThen(({ run, rows, skipped }) => {
    for (const s of skipped) console.error(`  ${mark.skip} ${s.path}: ${s.reason}`);
    if (!run) {
      print(ctx.json, { run: null }, () => "nothing to enrich");
      return okAsync(EXIT.ok);
    }
    const redraw = () => {
      if (ctx.json) return;
      const r = view(run.id).unwrapOr(undefined);
      if (r) status(progressLine(r));
    };
    const hooks: EnrichHooks = ctx.json
      ? {}
      : {
          onRow: (e) => {
            clearStatus();
            console.log(row(e));
            redraw();
          },
          onProgress: redraw,
        };
    return pl.enrich(rows, hooks).andThen(() =>
      lift(view(run.id)).map((last) => {
        clearStatus();
        if (last) print(ctx.json, last, () => report(last));
        return EXIT.ok;
      }),
    );
  });
};

export const enrich: Command = {
  name: "enrich",
  summary: "subtitles, seek previews and keyframe indexes for media on disk, now",
  description:
    "Without arguments, runs every pending enrichment immediately instead of waiting for its backoff. With a download number, runs that download's rows; with a directory inside the library, or a title in it (its IMDb id from `skoop library ls`, or its name), queues every tagged video under it (backfill) and runs them. --force re-queues rows that were already done, skipped or given up on. When the daemon is up it does the work and this command follows along; otherwise the work happens here.",
  args: "[download-number | dir | title | imdb-id]",
  options: {
    force: { type: "boolean", default: false, description: "re-queue finished rows too" },
    only: { type: "string", description: "run one enricher (subtitles, trickplay, keyframes), not all" },
    "dry-run": { type: "boolean", short: "n", default: false, description: "list what would run, run nothing" },
  },
  examples: [
    "skoop library enrich",
    "skoop library enrich 12",
    "skoop library enrich /srv/media/Movies --dry-run",
    "skoop library enrich tt1234567 --force",
    "skoop library enrich /srv/media --only keyframes",
  ],
  run: (ctx) => {
    const all = pipelineOf(ctx).enrichers.map((e) => e.name);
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
    const base: EnrichRequest = { ...(only !== undefined && { only: [only] }), force: ctx.flags.force === true };
    return target(ctx).andThen((t) => {
      const req = { ...base, ...t };
      if (ctx.flags["dry-run"] === true) return preview(ctx, req).mapErr(asUsage);
      return viaDaemon(ctx, req).orElse((f) =>
        f.scope === "daemon" || isDaemonError(f.message) ? errAsync(asUsage(f)) : inProcess(ctx, req).mapErr(asUsage),
      );
    });
  },
};

// A number is a download, a path is a directory, anything else is a title in
// the library, enriched through its folders.
const target = (ctx: Ctx): RA<Pick<EnrichRequest, "downloadId" | "dirs">> => {
  const words = ctx.positionals;
  const [arg] = words;
  if (arg === undefined) return okAsync({});
  if (words.length === 1 && /^\d+$/.test(arg)) return okAsync({ downloadId: Number(arg) });
  if (words.length === 1 && /^[./~]/.test(arg)) return okAsync({ dirs: [resolve(arg)] });
  const pl = pipelineOf(ctx);
  return resolveTitle(pl, ctx, words.join(" ")).andThen((item) =>
    foldersOf(pl.lib, item).andThen((dirs) =>
      dirs.length ? okAsync({ dirs }) : errAsync(usage(`${item.title} (${item.imdbId}) has no folder in the library`)),
    ),
  );
};

// The pipeline's `enrich` failures are the caller's mistake (a path outside
// the library, an unknown download); the daemon says the same with a 400.
const asUsage = (f: { scope: string; message: string }) =>
  f.scope === "enrich" ? usage(f.message.replace(/^daemon: HTTP 400 /, "")) : f;
