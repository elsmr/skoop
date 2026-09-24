import { type Episode, type Follow, type FollowState, isImdbId, isKind, type MediaItem } from "@skoop/contract";
import {
  dayOf,
  deleteFollow,
  emit,
  getFollow,
  getItem,
  isStale,
  listFollows,
  parseScope,
  type Pipeline,
  planFollow,
  satisfied,
  type Scope,
  scopeLabel,
  updateFollow,
  wantKey,
} from "@skoop/core";
import { checkFollows, startFollow } from "./download";
import { resolveTitle } from "./title";
import { type Command, commandHelp, type Ctx, EXIT, flag, pipelineOf, print, usage } from "./main";
import { confirm, isTty, pick, spinning } from "./prompt";
import { ago } from "./style";
import { c, imdb, mark, titled } from "./style";
import { err, errAsync, fail, lift, ok, okAsync, type R, type RA, Result, ResultAsync } from "@skoop/std/result";

const inTime = (iso: string, now = Temporal.Now.instant()) => {
  const ts = Temporal.Instant.from(iso);
  const d = ts.since(now, { largestUnit: "hours" }).round({ smallestUnit: "minutes", roundingMode: "ceil" });
  if (d.sign <= 0) return "now";
  if (d.hours === 0) return `in ${d.minutes}m`;
  if (d.hours < 24) return `in ${d.hours}h`;
  return `on ${dayOf(ts).toString()}`;
};

const describe = (
  f: Follow,
  item: MediaItem | undefined,
  cfg: { stale_days: Temporal.Duration },
  now = Temporal.Now.instant(),
) => {
  const scope = parseScope(f.scope).map(scopeLabel).unwrapOr(f.scope);
  const title = item ? titled(item) : f.imdbId;
  const tail =
    f.state === "done"
      ? c.green("done")
      : f.state === "paused"
        ? c.yellow("paused")
        : f.releasableAt !== null && Temporal.PlainDate.compare(f.releasableAt, dayOf(now)) > 0
          ? `waits for release ${f.releasableAt}`
          : isStale(f, cfg.stale_days, now)
            ? c.yellow(
                `stale: wanting since ${f.wantingSince ? dayOf(Temporal.Instant.from(f.wantingSince)).toString() : "?"}${f.lastError ? ` (${f.lastError})` : ""}`,
              )
            : [
                f.lastFoundAt ? `last grab ${ago(f.lastFoundAt, now)}` : undefined,
                f.lastError ? c.dim(f.lastError) : undefined,
                `next check ${inTime(f.nextAt, now)}`,
              ]
                .filter((s) => s !== undefined)
                .join(" · ");
  return `${c.dim(`#${f.id}`)}  ${title} · ${scope}${f.quality ? ` · ${f.quality}` : ""} · ${tail}  ${c.dim(imdb(f.imdbId))}`;
};

export const followLine = (ctx: Ctx, f: Follow): string =>
  describe(f, getItem(ctx.db, f.imdbId).unwrapOr(undefined), ctx.config.follow);

const listAll = (ctx: Ctx): RA<number> =>
  lift(listFollows(ctx.db)).map((all) => {
    const shown = ctx.flags.all === true ? all : all.filter((f) => f.state !== "done");
    print(ctx.json, shown, () =>
      shown.length
        ? shown.map((f) => followLine(ctx, f)).join("\n")
        : `nothing followed${all.length ? ` (${all.length} done: --all)` : ""}; try: skoop follow '<title>'`,
    );
    return EXIT.ok;
  });

// A follow by its number, or every follow of a title by its IMDb id.
const targets = (ctx: Ctx, raw: string | undefined): R<Follow[]> => {
  if (raw !== undefined && isImdbId(raw))
    return listFollows(ctx.db, { imdbId: raw }).andThen((fs) =>
      fs.length ? ok(fs) : err(fail("follow", `nothing follows ${raw}`)),
    );
  const id = Number(raw);
  if (!Number.isInteger(id))
    return err(usage(`follow number or IMDb id expected, got '${raw ?? ""}' (see: skoop follow ls)`));
  return getFollow(ctx.db, id).andThen((f) => (f ? ok([f]) : err(fail("follow", `no follow #${id}`))));
};

const setState = (ctx: Ctx, raw: string | undefined, state: FollowState): RA<number> =>
  lift(
    targets(ctx, raw).andThen((fs) =>
      Result.combine(
        fs.map((f) =>
          updateFollow(ctx.db, f.id, {
            state,
            ...(state === "active" ? { nextAt: Temporal.Now.instant() } : {}),
          }).andThen((u) => emit(ctx.db, `follow.${state}`, { follow: u.id, scope: u.scope }).map(() => u)),
        ),
      ),
    ),
  ).map((fs) => {
    for (const f of fs) console.log(followLine(ctx, f));
    return EXIT.ok;
  });

const remove = (ctx: Ctx, raws: string[]): RA<number> => {
  const doomed =
    ctx.flags.all === true
      ? listFollows(ctx.db)
      : raws.length
        ? Result.combine(raws.map((raw) => targets(ctx, raw))).map((fs) => fs.flat())
        : err(usage("give follow numbers or IMDb ids, or --all"));
  return lift(
    doomed.andThen((fs) =>
      Result.combine(
        fs.map((f) =>
          deleteFollow(ctx.db, f.id)
            .andThen(() => emit(ctx.db, "follow.removed", { follow: f.id, scope: f.scope }))
            .map(() => f),
        ),
      ),
    ),
  ).map((fs) => {
    for (const f of fs) console.log(`${mark.ok} removed ${followLine(ctx, f)}`);
    if (fs.length === 0) console.log("nothing to remove");
    return EXIT.ok;
  });
};

const checkNow = (ctx: Ctx, raw: string | undefined): RA<number> =>
  lift(raw === undefined ? ok(undefined) : targets(ctx, raw).map((fs) => fs.map((f) => f.id)))
    .andThen((ids) => checkFollows(ctx, ids))
    .map((fs) => {
      for (const f of fs) console.log(followLine(ctx, f));
      return EXIT.ok;
    });

const seasonsOf = (eps: Episode[]) => [...new Set(eps.map((e) => e.season))].toSorted((a, b) => a - b);

// Flags first; a terminal asks; a script gets "new episodes only".
const resolveScope = (ctx: Ctx, item: MediaItem, eps: Episode[]): RA<Scope> => {
  if (item.kind === "movie") return okAsync({ kind: "movie" });
  const season = Number(flag(ctx, "season"));
  const episode = Number(flag(ctx, "episode"));
  const from = Number(flag(ctx, "from"));
  if (flag(ctx, "season") !== undefined && !(Number.isInteger(season) && season > 0))
    return errAsync(usage("--season expects one number"));
  if (flag(ctx, "episode") !== undefined && !(Number.isInteger(episode) && episode > 0 && season))
    return errAsync(usage("--episode expects a number and needs --season"));
  if (flag(ctx, "from") !== undefined && !(Number.isInteger(from) && from > 0))
    return errAsync(usage("--from expects a season number"));
  if (season && episode) return okAsync({ kind: "episode", season, episode });
  if (season) return okAsync({ kind: "season", season });
  if (from) return okAsync({ kind: "from", season: from });
  if (ctx.flags.all === true) return okAsync({ kind: "all" });
  if (ctx.flags.new === true || ctx.flags.yes === true || !isTty()) return okAsync({ kind: "new" });
  const seasons = seasonsOf(eps);
  const latest = seasons.at(-1);
  return pick<"new" | "from" | "all">("What to follow?", [
    { value: "new", label: "New episodes only", hint: "airing from today" },
    ...(latest === undefined ? [] : [{ value: "from" as const, label: "From a season", hint: `S01–S${latest}` }]),
    { value: "all", label: "Everything missing", hint: `${eps.length} episodes known` },
  ]).andThen((choice) =>
    choice === "from"
      ? pick(
          "From which season?",
          seasons.map((s) => ({
            value: s,
            label: `Season ${s}`,
            hint: `${eps.filter((e) => e.season === s).length} episodes`,
          })),
        ).map((s): Scope => ({ kind: "from", season: s }))
      : okAsync<Scope>({ kind: choice }),
  );
};

// A scope already on disk has nothing to wait for: a movie you have, an ended
// series you have in full. Said instead of a follow that is done on creation.
const onDisk = (pl: Pipeline, item: MediaItem, scope: Scope): RA<boolean> =>
  pl.facts(item).map((f) => {
    const today = Temporal.Now.plainDateISO("UTC");
    const since = scope.kind === "new" ? today.toString() : null;
    return satisfied(scope, item, planFollow({ scope, follow: { since }, item, ...f, today }));
  });

const add = (ctx: Ctx): RA<number> => {
  const query = ctx.positionals.join(" ").trim();
  const kind = flag(ctx, "kind");
  if (kind !== undefined && !isKind(kind)) return errAsync(usage(`--kind expects movie or series, got ${kind}`));
  const pl = pipelineOf(ctx);
  return resolveTitle(pl, ctx, query, kind)
    .andThen((i) =>
      ResultAsync.combine([okAsync(i), i.kind === "movie" ? okAsync<Episode[]>([]) : pl.meta.episodes(i.imdbId)]),
    )
    .andThen(([i, eps]) => resolveScope(ctx, i, eps).map((scope) => ({ i, scope })))
    .andThen(({ i, scope }) =>
      i.kind === "series" &&
      i.status === "ended" &&
      scope.kind !== "season" &&
      scope.kind !== "episode" &&
      !ctx.flags.yes
        ? (isTty() ? confirm(`${i.title} has ended; follow anyway?`, false) : okAsync(false)).andThen((go) =>
            go ? okAsync({ i, scope }) : errAsync(fail("follow", `${i.title} has ended; use get for the backlog`)),
          )
        : okAsync({ i, scope }),
    )
    .andThen(({ i, scope }) =>
      onDisk(pl, i, scope).andThen((done) => {
        if (done) {
          console.log(`${titled(i)} is already on disk; nothing to follow`);
          return okAsync(EXIT.ok);
        }
        return ctx.flags["dry-run"] === true ? dryRun(pl, ctx, i, scope) : start(ctx, i, scope);
      }),
    );
};

const start = (ctx: Ctx, item: MediaItem, scope: Scope): RA<number> =>
  startFollow(ctx, item, scope).map((f) => {
    print(ctx.json, f, () => followLine(ctx, f));
    return EXIT.ok;
  });

const wantText = (w: { season?: number; episode?: number }) =>
  w.season === undefined ? "movie" : `${wantKey(w)}${w.episode === undefined ? " (pack)" : ""}`;

const dryRun = (pl: Pipeline, ctx: Ctx, item: MediaItem, scope: Scope): RA<number> =>
  spinning(`Searching for ${item.title}`, () => pl.previewFollow(item, scope, flag(ctx, "quality"))).map((p) => {
    print(ctx.json, { item, scope, ...p }, () =>
      [
        `would follow ${item.title} · ${scopeLabel(scope)}${flag(ctx, "quality") ? ` · ${flag(ctx, "quality")}` : ""}`,
        ...p.plan.notes.map((n) => `  ${n}`),
        ...p.picks.map(({ want, best, total }) =>
          best
            ? `  ${wantText(want)}: would add ${best.release.title}  ${c.dim(`score ${best.score}`)}`
            : `  ${wantText(want)}: ${total ? `${total} releases, none acceptable` : "no releases"} — would keep waiting`,
        ),
        ...(p.plan.wants.length === 0 && p.plan.notes.length === 0 ? ["  nothing wanted right now"] : []),
      ].join("\n"),
    );
    return EXIT.ok;
  });

const ls: Command = {
  name: "ls",
  summary: "what is followed, and when each is checked next",
  options: { all: { type: "boolean", default: false, description: "include follows that are done" } },
  examples: ["skoop follow ls", "skoop follow ls --all --json"],
  run: listAll,
};

const rm: Command = {
  name: "rm",
  summary: "stop following; what is on disk stays",
  args: "<number | imdb-id>...",
  options: { all: { type: "boolean", default: false, description: "remove every follow" } },
  examples: ["skoop follow rm 3", "skoop follow rm --all"],
  run: (ctx) => remove(ctx, ctx.positionals),
};

const pause: Command = {
  name: "pause",
  summary: "stop checking a follow until resumed",
  args: "<number | imdb-id>",
  run: (ctx) => setState(ctx, ctx.positionals[0], "paused"),
};

const resume: Command = {
  name: "resume",
  summary: "check a paused follow again, starting now",
  args: "<number | imdb-id>",
  run: (ctx) => setState(ctx, ctx.positionals[0], "active"),
};

const check: Command = {
  name: "check",
  summary: "search now instead of waiting for the daemon: every active follow, or one",
  args: "[number | imdb-id]",
  examples: ["skoop follow check", "skoop follow check 3"],
  run: (ctx) => checkNow(ctx, ctx.positionals[0]),
};

export const follow: Command = {
  name: "follow",
  summary: "keep wanting a series or movie as it airs or comes out; list, pause, remove follows",
  args: "<title | imdb-id>",
  description:
    "A follow is `download` that keeps running: the daemon re-checks it (hourly while something is fresh, every follow.check_hours otherwise), grabs what your quality profile accepts, and stops when the scope is on disk. Movies are not searched before their digital or disc release date (theatrical + follow.movie_wait_days when unknown), which keeps cams out. Series default to new episodes only; --from, --all or --season widen that. A series that has ended is a `download`, not a follow.",
  subcommands: [ls, rm, pause, resume, check],
  options: {
    season: { type: "string", description: "follow one season (series)" },
    episode: { type: "string", description: "one episode; needs --season" },
    from: { type: "string", description: "everything from this season on" },
    all: { type: "boolean", default: false, description: "every missing episode, past and future" },
    new: { type: "boolean", default: false, description: "new episodes only (the default when not asked)" },
    kind: { type: "string", description: "movie | series" },
    yes: { type: "boolean", short: "y", default: false, description: "take the top match, never prompt" },
    quality: { type: "string", description: "pin a quality profile to this follow" },
    client: { type: "string", description: "pin a torrent client to this follow" },
    "dry-run": {
      type: "boolean",
      short: "n",
      default: false,
      description: "show what would be followed and grabbed right now; write nothing",
    },
  },
  examples: [
    "skoop follow 'quiet signal'",
    "skoop follow 'quiet signal' --from 3",
    "skoop follow 'quiet signal' --all --dry-run",
    "skoop follow 'harbor lights 2027'",
    "skoop follow ls",
  ],
  run: (ctx) => (ctx.positionals.length === 0 ? errAsync(usage(commandHelp(follow), EXIT.ok)) : add(ctx)),
};
