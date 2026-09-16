import {
  attemptAsync,
  err,
  errAsync,
  fail,
  getJob,
  isHookEvent,
  type Job,
  ok,
  type R,
  Result,
  traverse,
} from "@skoop/core";
import { type Command, type Ctx, EXIT, pipelineOf, print, usage } from "./main";
import { imdb } from "./style";

const row = (j: Job) =>
  `${String(j.id).padStart(4)}  ${j.state.padEnd(11)} ${imdb(j.imdbId)} ${(j.episodeKey ?? "").padEnd(7)} ${j.release.title}${j.paths[0] ? `\n      → ${j.paths[0]}` : ""}`;

const printJobs = (ctx: Ctx, jobs: Job[]) =>
  print(ctx.json, jobs, () => (jobs.length ? jobs.map(row).join("\n") : "no jobs"));

const jobById = (ctx: Ctx, scope: string, raw: string | undefined): R<Job> =>
  getJob(ctx.db, Number(raw)).andThen((job) => (job ? ok(job) : err(fail(scope, `no job ${raw}`))));

export const hook: Command = {
  name: "hook",
  summary: "called by the torrent client when a torrent finishes (installed by init)",
  args: "<client> <torrent-id> <downloaded|seeded>",
  description:
    "Imports the torrent into the library on 'downloaded'; removes it from the client on 'seeded'. Safe to call twice. Hands the event to the running daemon when there is one, otherwise does the work in this process.",
  run: (ctx) => {
    const [client, torrentId, event] = ctx.positionals;
    if (!client || !torrentId || !event || !isHookEvent(event))
      return errAsync(usage("usage: skoop hook <client> <torrent-id> <downloaded|seeded>"));
    const url = `http://${ctx.config.daemon.listen}/hooks/${client}/${encodeURIComponent(torrentId)}/${event}`;
    const viaDaemon = attemptAsync("hook", fetch(url, { method: "POST", signal: AbortSignal.timeout(30_000) }))
      .andThen((res) =>
        res.ok
          ? attemptAsync(
              "hook",
              res.json().then((body: { job: Job | null }) => body.job ?? undefined),
            )
          : attemptAsync("hook", res.text()).andThen((t) => errAsync(fail("hook", `daemon: ${t}`))),
      )
      .map((job) => ({ job, via: "daemon" }));
    return viaDaemon
      .orElse((f) =>
        /daemon:/.test(f.message)
          ? errAsync(f)
          : pipelineOf(ctx)
              .onHook(client, torrentId, event)
              .map((job) => ({ job, via: "in-process" })),
      )
      .map(({ job, via }) => {
        if (ctx.verbose) console.error(`handled ${via}`);
        if (job) printJobs(ctx, [job]);
        else if (ctx.verbose) console.error(`no job for ${client} torrent ${torrentId}`);
        return EXIT.ok;
      });
  },
};

export const process_: Command = {
  name: "process",
  summary: "reconcile every active job with the torrent client (backstop for missed hooks)",
  description:
    "Imports anything finished downloading, finishes anything done seeding, fails jobs whose torrent vanished. Idempotent; `watch` runs this on a timer.",
  run: (ctx) => {
    return pipelineOf(ctx)
      .processAll()
      .map((jobs) => {
        printJobs(ctx, jobs);
        return EXIT.ok;
      });
  },
};

export const rm: Command = {
  name: "rm",
  summary: "abandon jobs: remove their torrents and data from the client",
  args: "<job-id>...",
  options: { "keep-files": { type: "boolean", default: false, description: "leave the downloaded data in place" } },
  examples: ["skoop rm 7", "skoop rm 7 8 9 --keep-files"],
  run: (ctx) => {
    if (ctx.positionals.length === 0) return errAsync(usage("give one or more job ids"));
    const pl = pipelineOf(ctx);
    return Result.combine(ctx.positionals.map((raw) => jobById(ctx, "rm", raw)))
      .asyncAndThen((jobs) => traverse(jobs, (job) => pl.abandon(job, ctx.flags["keep-files"] !== true)))
      .map((js) => {
        printJobs(ctx, js);
        return EXIT.ok;
      });
  },
};
