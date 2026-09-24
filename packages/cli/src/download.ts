import {
  type Episode,
  err,
  errAsync,
  fail,
  type Follow,
  isImdbId,
  isKind,
  type Download,
  type Kind,
  lift,
  type MediaItem,
  ok,
  okAsync,
  type R,
  type RA,
  Result,
  ResultAsync,
  type Scored,
  traverse,
} from "@skoop/contract";
import {
  BUILTIN,
  confident,
  effectiveQuality,
  getDownload,
  getFollow,
  paths,
  publicUrl,
  type Found,
  libraryIds,
  listFollows,
  type Pipeline,
  planWants,
  plausible,
  releasableAt,
  releaseKey,
  type Scope,
  scopeLabel,
  scopeText,
  splitQuery,
  wantKey,
  type Want,
} from "@skoop/core";
import * as v from "valibot";
import { type Command, commandHelp, type Ctx, EXIT, flag, pipelineOf, print, toDaemon, usage } from "./main";
import { choice, confirm, isTty, pick, pickMany, spinning } from "./prompt";
import { downloadDetail, downloadList } from "./status";
import { c, imdb, mark, titled } from "./style";

const label = (i: MediaItem) => `${titled(i)} · ${i.kind} · ${imdb(i.imdbId)}`;

const parseSeasons = (raw: string | undefined): R<number[] | undefined> => {
  if (!raw) return ok(undefined);
  const nums = raw.split(",").map((s) => Number(s.trim()));
  return nums.every((n) => Number.isInteger(n) && n > 0)
    ? ok(nums)
    : err(fail("usage", "--season expects numbers like 1,2"));
};

// Ambiguity is broken by the library first: if exactly one candidate is
// already on disk, that is the one being asked about. With a `verb`, a title
// picked without asking is confirmed in a terminal: a typo still finds a title.
export const resolveItem = (
  pl: Pipeline,
  ctx: Ctx,
  title: string,
  year: number | undefined,
  kind?: Kind,
  verb?: string,
): RA<MediaItem> =>
  ResultAsync.combine([pl.meta.search(title, kind), libraryIds(pl.lib)]).andThen(([items, inLibrary]) => {
    if (items.length === 0) return errAsync(fail("download", `nothing found for "${title}"`));
    const held = items.filter((i) => inLibrary.has(i.imdbId));
    const sure =
      confident(title, year, items) ??
      (held.length === 1 ? held[0] : undefined) ??
      (ctx.flags.yes === true ? plausible(title, items) : undefined);
    const ask = verb !== undefined && isTty() && ctx.flags.yes !== true && ctx.flags["dry-run"] !== true;
    if (sure && !ask) return okAsync(sure);
    if (sure)
      return confirm(`${verb} ${label(sure)}?`).andThen((go) =>
        go ? okAsync(sure) : errAsync(usage("nothing done", EXIT.ok)),
      );
    const top = items.slice(0, 8);
    if (!isTty())
      return errAsync(
        choice(
          `"${title}" is ambiguous; pass --imdb <id>${ctx.flags.yes === true ? "" : " or --yes"}`,
          top.map(label),
          ctx.json,
        ),
      );
    return pick(
      `Which "${title}"?`,
      top.map((i) => ({ value: i, label: label(i), hint: i.overview?.slice(0, 80) })),
    );
  });

// A series already in the library means "everything aired that I don't have";
// a new series asks which seasons unless --yes takes them all.
const resolveSeasons = (
  ctx: Ctx,
  item: MediaItem,
  eps: Episode[],
  inLibrary: boolean,
  given: number[] | undefined,
): RA<number[] | undefined> => {
  if (given || item.kind === "movie" || inLibrary || ctx.flags.yes === true) return okAsync(given);
  const seasons = [...new Set(eps.map((e) => e.season))].toSorted((a, b) => a - b);
  if (seasons.length <= 1) return okAsync(undefined);
  if (!isTty())
    return errAsync(
      choice(`${item.title} has ${seasons.length} seasons; pass --season 1,2 or --yes for all`, seasons, ctx.json),
    );
  return pickMany(
    "Which seasons?",
    seasons.map((s) => ({ value: s, label: `Season ${s} (${eps.filter((e) => e.season === s).length} episodes)` })),
  );
};

const explain = (scored: Scored[], profileName: string, json: boolean) =>
  console.error(
    json
      ? JSON.stringify({ quality: profileName, candidates: scored.slice(0, 15) }, null, 2)
      : [
          `profile ${profileName} · ${scored.filter((s) => !s.rejected).length} of ${scored.length} acceptable`,
          ...scored
            .slice(0, 15)
            .map(
              (s) =>
                `${s.rejected ? "✗" : "✓"} ${String(s.score).padStart(4)} ${s.release.title}${s.mbps ? c.dim(`  ${s.mbps.toFixed(1)} Mbps`) : ""}  ${s.rejected ?? s.reasons.join(" ")}`,
            ),
        ].join("\n"),
  );

// What the daemon answers with; the rows are read back from the database it wrote.
const Ids = v.array(v.object({ id: v.number() }));
const Checked = v.array(v.object({ follow: v.object({ id: v.number() }), downloads: Ids, notes: v.array(v.string()) }));
const Added = v.object({
  downloads: Ids,
  skipped: v.array(v.object({ want: v.string(), reason: v.string() })),
  notes: v.array(v.string()),
});
const downloadsOf = (ctx: Ctx, ids: v.InferOutput<typeof Ids>): Download[] =>
  ids.flatMap(({ id }) => getDownload(ctx.db, id).unwrapOr(undefined) ?? []);
const followOf = (ctx: Ctx, id: number): R<Follow> =>
  getFollow(ctx.db, id).andThen((f) => (f ? ok(f) : err(fail("follow", `no follow #${id}`))));

const added = (d: Download) => `${mark.ok} download ${d.id}: ${d.release.title} → ${d.client}`;

// Search now, in the daemon: the follows named, or every active one.
export const checkFollows = (ctx: Ctx, ids?: number[]): RA<Follow[]> =>
  spinning(ids ? `Searching for follow #${ids.join(", #")}` : "Searching for every active follow", () =>
    toDaemon(ctx, "follow", "/api/follows/check", Checked, { ids }),
  ).andThen((checked) =>
    lift(
      Result.combine(
        checked.map((r) => {
          for (const n of r.notes) console.error(`  ${n}`);
          for (const d of downloadsOf(ctx, r.downloads)) console.log(added(d));
          return followOf(ctx, r.follow.id);
        }),
      ),
    ),
  );

// Create (or revive) and run once, so a backlog scope starts grabbing now
// and a movie says what it is waiting for.
export const startFollow = (ctx: Ctx, item: MediaItem, scope: Scope): RA<Follow> =>
  toDaemon(ctx, "follow", "/api/follows", v.object({ id: v.number() }), {
    imdbId: item.imdbId,
    scope: scopeText(scope),
    quality: flag(ctx, "quality"),
    client: flag(ctx, "client"),
  }).andThen(({ id }) => {
    console.error(`${mark.ok} following ${item.title} · ${scopeLabel(scope)}  ${c.dim(`(#${id}; skoop follow ls)`)}`);
    return checkFollows(ctx, [id]).andThen(() => lift(followOf(ctx, id)));
  });

// The follow a want maps onto when the user chooses to wait for it.
const scopeOf = (w: Want): Scope =>
  w.item.kind === "movie"
    ? { kind: "movie" }
    : w.season === undefined
      ? { kind: "all" }
      : w.episode === undefined
        ? { kind: "season", season: w.season }
        : { kind: "episode", season: w.season, episode: w.episode };

const wantLabel = (w: Want) => [w.item.title, wantKey(w)].filter(Boolean).join(" ");

const rankList = (scored: Scored[]) =>
  scored.slice(0, 15).map((s) => ({
    value: s,
    label: s.release.title,
    hint: s.rejected ? `✗ ${s.rejected}` : `${s.score} · ${s.reasons.join(" ")}`,
  }));

// Nothing passed the profile. A terminal asks; a script is told what would
// have decided.
const nothingAcceptable = (
  pl: Pipeline,
  ctx: Ctx,
  want: Want,
  found: Found,
  next: { retry: (ctx: Ctx) => RA<Download[]>; take: (s: Scored) => RA<Download[]> },
): RA<Download[]> => {
  const what = wantLabel(want);
  const { scored } = found;
  const summary = `${pl.emptyReason(found)} for ${what}`;
  // Nothing to relax or pick from; the only way forward is an indexer.
  if (!found.outcomes.length)
    return errAsync(
      fail(
        "download",
        `${summary}: add one at ${publicUrl(ctx.config)}/settings/indexers or as [indexers.*] in ${paths.configFile} (skoop follow grabs it once one exists)`,
      ),
    );
  if (!isTty() || ctx.flags.yes === true)
    return errAsync(
      fail(
        "download",
        `${summary} (skoop follow to wait for one, --dry-run to see why, --quality hd or --pick to relax)`,
      ),
    );
  const profiles = [
    ...Object.keys(BUILTIN),
    ...Object.keys(effectiveQuality(ctx.config, ctx.db).unwrapOr({ profiles: ctx.config.quality.profiles }).profiles),
  ].filter((p) => p !== flag(ctx, "quality"));
  return pick<"wait" | "profile" | "pick" | "quit">(`${summary}. What now?`, [
    { value: "wait", label: "Wait for one", hint: "follow it; the daemon grabs the first acceptable release" },
    { value: "profile", label: "Try another quality profile" },
    ...(scored.length ? [{ value: "pick" as const, label: "Pick one anyway", hint: "overrides the profile" }] : []),
    { value: "quit", label: "Quit" },
  ]).andThen((what2): RA<Download[]> => {
    switch (what2) {
      case "wait":
        return startFollow(ctx, want.item, scopeOf(want)).map(() => []);
      case "profile":
        return pick(
          "Which profile?",
          profiles.map((p) => ({ value: p, label: p })),
        ).andThen((p) => next.retry({ ...ctx, flags: { ...ctx.flags, quality: p } }));
      case "pick":
        return pick("Which release?", rankList(scored)).andThen(next.take);
      case "quit":
        return okAsync([]);
    }
  });
};

const parseEpisode = (raw: string | undefined, seasons: number[] | undefined): R<number | undefined> => {
  if (!raw) return ok(undefined);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return err(fail("usage", "--episode expects a number"));
  return seasons?.length === 1 ? ok(n) : err(fail("usage", "--episode needs exactly one --season"));
};

// One want, grabbed by the daemon: the release it picks, or the one picked
// here (`release`, by info hash or title). `why` is its reason when it did not.
const request = (ctx: Ctx, want: Want, release?: string): RA<{ got: Download[]; why?: string }> =>
  spinning(`Searching for ${wantLabel(want)}`, () =>
    toDaemon(ctx, "download", "/api/downloads", Added, {
      imdbId: want.item.imdbId,
      seasons: want.season === undefined ? undefined : [want.season],
      episode: want.episode,
      replace: ctx.flags.force === true,
      quality: flag(ctx, "quality"),
      client: flag(ctx, "client"),
      release,
    }),
  ).map((r) => {
    for (const n of r.notes) console.error(n);
    return { got: downloadsOf(ctx, r.downloads), why: r.skipped[0]?.reason };
  });
const said = ({ got, why }: { got: Download[]; why?: string }, want: Want) => {
  if (!got.length && why !== undefined) console.error(`${want.item.title} ${why}`);
  return got;
};

// Only a dry run, --pick, or a daemon that found nothing acceptable searches
// here; otherwise the daemon searches once and picks.
const grab = (pl: Pipeline, ctx: Ctx, want: Want): RA<Download[]> =>
  pl.existing(want).asyncAndThen((dup): RA<Download[]> => {
    if (dup && ctx.flags.force !== true) {
      console.error(
        `already ${dup.state}: ${dup.release.title}${dup.paths[0] ? ` → ${dup.paths[0]}` : ""} (download ${dup.id}; --force to fetch anyway)`,
      );
      return okAsync([]);
    }
    const quality = flag(ctx, "quality");
    const take = (s: Scored) => request(ctx, want, releaseKey(s.release)).map((r) => said(r, want));
    const next = { retry: (c2: Ctx) => grab(pl, c2, want), take };
    const searched = (then: (found: Found) => RA<Download[]>) =>
      lift(pl.profileFor(want, quality)).andThen(({ name }) =>
        spinning(`Searching for ${wantLabel(want)}`, () => pl.search(want, quality)).andThen((found) => {
          if (ctx.flags["dry-run"] === true) explain(found.scored, name, ctx.json);
          return found.scored.some((s) => !s.rejected) ? then(found) : nothingAcceptable(pl, ctx, want, found, next);
        }),
      );
    if (ctx.flags["dry-run"] === true)
      return searched((found) =>
        pl
          .downloader(flag(ctx, "client"))
          .andThen((d) => pl.diskGate(d, found.scored))
          .map((s) => {
            console.error(`would add: ${s.release.title}  ${c.dim(`score ${s.score}`)}`);
            return [];
          }),
      );
    if (ctx.flags.pick === true && isTty())
      return searched((found) =>
        pick("Which release?", rankList(found.scored.filter((s) => !s.rejected))).andThen(take),
      );
    return request(ctx, want).andThen((r) =>
      r.got.length || r.why === undefined || / already /.test(r.why)
        ? okAsync(said(r, want))
        : searched(() => errAsync(fail("download", `${want.item.title} ${r.why}`))),
    );
  });

// A movie before its digital/disc date has only cams to offer. Say so and
// offer to wait instead of searching.
const unreleased = (pl: Pipeline, ctx: Ctx, raw: MediaItem): RA<MediaItem | undefined> =>
  pl.dated(raw).andThen((item) => {
    const at = releasableAt(item, ctx.config.follow.movie_wait_days);
    const today = Temporal.Now.plainDateISO("UTC");
    if (at === undefined || Temporal.PlainDate.compare(at, today) <= 0 || ctx.flags.force === true)
      return okAsync(item);
    const theatrical = item.released?.theatrical;
    const why = item.released?.digital
      ? `digital release ${item.released.digital}`
      : item.released?.physical
        ? `disc release ${item.released.physical}`
        : `in cinemas ${theatrical && Temporal.PlainDate.compare(theatrical, today) > 0 ? "from" : "since"} ${theatrical}; searching from ${at}`;
    console.error(`${item.title} is not out yet (${why}); anything listed now is a cam.`);
    const wait =
      !isTty() || ctx.flags.yes === true ? okAsync(false) : confirm("Follow it and grab a release when it is out?");
    return wait.andThen((go) =>
      go
        ? startFollow(ctx, item, { kind: "movie" }).map(() => undefined)
        : errAsync(fail("download", "not released yet; skoop follow to wait, --force to search anyway")),
    );
  });

// After a series is fetched: keep it coming, unless it is over or already followed.
const offerFollow = (pl: Pipeline, ctx: Ctx, item: MediaItem): RA<void> => {
  if (item.kind !== "series" || item.status === "ended") return okAsync(undefined);
  return lift(listFollows(ctx.db, { imdbId: item.imdbId, state: "active" })).andThen((existing) => {
    if (existing.length) return okAsync(undefined);
    const go = isTty() && ctx.flags.yes !== true ? confirm(`Follow ${item.title} for new episodes?`) : okAsync(false);
    return go.andThen((yes) =>
      yes ? startFollow(ctx, item, { kind: "new" }).map(() => undefined) : okAsync(undefined),
    );
  });
};

const row = (j: Download) =>
  `${String(j.id).padStart(4)}  ${j.state.padEnd(11)} ${imdb(j.imdbId)} ${(j.episodeKey ?? "").padEnd(7)} ${j.release.title}${j.paths[0] ? `\n      → ${j.paths[0]}` : ""}`;

const byId = (ctx: Ctx, raw: string | undefined): R<Download> =>
  getDownload(ctx.db, Number(raw)).andThen((download) =>
    download ? ok(download) : err(fail("download", `no download ${raw}`)),
  );

const ls: Command = {
  name: "ls",
  summary: "every download, newest first: in flight, seeding, done or failed",
  examples: ["skoop download ls", "skoop download ls --json"],
  run: downloadList,
};

const show: Command = {
  name: "show",
  summary: "one download in full: release, files, enrichment, events",
  args: "<id>",
  examples: ["skoop download show 7"],
  run: (ctx) => {
    const [raw] = ctx.positionals;
    const id = Number(raw);
    return raw !== undefined && Number.isInteger(id)
      ? downloadDetail(ctx, id)
      : errAsync(usage(`download id expected, got '${raw ?? ""}' (see: skoop download ls)`));
  },
};

const rm: Command = {
  name: "rm",
  summary: "abandon downloads: remove their torrents and data from the client",
  args: "<id>...",
  options: { "keep-files": { type: "boolean", default: false, description: "leave the downloaded data in place" } },
  examples: ["skoop download rm 7", "skoop download rm 7 8 9 --keep-files"],
  run: (ctx) => {
    if (ctx.positionals.length === 0) return errAsync(usage("give one or more download ids"));
    const pl = pipelineOf(ctx);
    return Result.combine(ctx.positionals.map((raw) => byId(ctx, raw)))
      .asyncAndThen((downloads) =>
        traverse(downloads, (download) => pl.abandon(download, ctx.flags["keep-files"] !== true)),
      )
      .map((js) => {
        print(ctx.json, js, () => js.map(row).join("\n"));
        return EXIT.ok;
      });
  },
};

export const download: Command = {
  name: "download",
  summary: "download a title once, best release first; list, show or abandon downloads",
  args: "<title> [year]",
  description:
    "Resolves the title against metadata providers (prompts when ambiguous), searches all indexers, scores releases against your quality profile and adds the winner. Series: fetch all seasons or pick some.",
  options: {
    season: { type: "string", description: "seasons to fetch, e.g. 1,2 (series only)" },
    episode: { type: "string", description: "a single episode; requires one --season" },
    imdb: { type: "string", description: "skip the search: fetch exactly this IMDb id" },
    kind: { type: "string", description: "movie | series" },
    yes: { type: "boolean", short: "y", default: false, description: "take the top match, never prompt" },
    pick: { type: "boolean", default: false, description: "choose the release yourself from the ranked list" },
    force: {
      type: "boolean",
      default: false,
      description: "fetch even if already in the library, or not released yet",
    },
    client: { type: "string", description: "torrent client to use when several are configured" },
    quality: {
      type: "string",
      description: "quality profile for this run (builtin: uhd, hd, compact, or [profiles.*])",
    },
    "dry-run": {
      type: "boolean",
      short: "n",
      default: false,
      description: "rank every candidate and say why each is rejected; add nothing",
    },
  },
  subcommands: [ls, show, rm],
  examples: [
    "skoop download 'harbor lights 2017'",
    "skoop download 'quiet signal' --season 1,2 --yes",
    "skoop download 'quiet signal s03e05' --quality hd --dry-run",
    "skoop download --imdb tt0000001 --dry-run",
    "skoop download ls",
  ],
  run: (ctx) => {
    const query = ctx.positionals.join(" ").trim();
    const id = flag(ctx, "imdb");
    const kind = flag(ctx, "kind");
    if (!query && !id) return errAsync(usage(commandHelp(download), EXIT.ok));
    if (id !== undefined && !isImdbId(id)) return errAsync(usage(`--imdb expects ttNNNNNNN, got ${id}`));
    if (kind !== undefined && !isKind(kind)) return errAsync(usage(`--kind expects movie or series, got ${kind}`));
    const pl = pipelineOf(ctx);
    const q = splitQuery(query);
    const item = id
      ? pl.meta.get(id, kind).andThen((i) => (i ? okAsync(i) : errAsync(fail("download", `${id} not found`))))
      : resolveItem(pl, ctx, q.title, q.year, kind, "Download");
    const seasonFlag = parseSeasons(flag(ctx, "season")).map(
      (s) => s ?? (q.season === undefined ? undefined : [q.season]),
    );
    const fetch = (i: MediaItem): RA<number> =>
      ResultAsync.combine([pl.facts(i), lift(seasonFlag)])
        .andThen(([facts, given]) =>
          resolveSeasons(ctx, i, facts.episodes, facts.have.size > 0, given).andThen((seasons) =>
            lift(
              parseEpisode(flag(ctx, "episode") ?? (q.episode === undefined ? undefined : String(q.episode)), seasons),
            ).map((episode) => ({
              item: i,
              plan: planWants({
                item: i,
                ...facts,
                seasons,
                episode,
                replace: ctx.flags.force === true,
                today: Temporal.Now.plainDateISO("UTC"),
              }),
            })),
          ),
        )
        .andThen(({ plan: { wants, notes } }) => {
          for (const n of notes) console.error(n);
          return traverse(wants, (w) => grab(pl, ctx, w)).andThen((got) =>
            offerFollow(pl, ctx, i).map(() => got.flat()),
          );
        })
        .map((downloads) => {
          if (downloads.length || ctx.json) print(ctx.json, downloads, () => downloads.map(added).join("\n"));
          return EXIT.ok;
        });
    return item.andThen((i) => unreleased(pl, ctx, i)).andThen((i) => (i ? fetch(i) : okAsync(EXIT.ok)));
  },
};
