import { statSync } from "node:fs";
import { basename, dirname, relative, sep } from "node:path";
import * as clack from "@clack/prompts";
import { isImdbId, type Kind, type MediaItem, type MetadataService } from "@skoop/contract";
import {
  type Applied,
  apply,
  buildAdapters,
  gb,
  cached,
  CONFLICT,
  effectiveLibrary,
  emit,
  isStrategy,
  metadataService,
  type Move,
  NO_MEDIA,
  norm,
  type Proposal,
  proposeAll,
  type Resolution,
  scan,
  type Templates,
  templatesFrom,
} from "@skoop/core";
import { type Command, type Ctx, EXIT, flag, pipelineOf, print, usage } from "./main";
import { isTty, pick, text } from "./prompt";
import { c, imdb, mark, section, titled } from "./style";
import { attempt, errAsync, okAsync, type RA, settle, traverse } from "@skoop/std/result";

// Filesystem and NAS artifacts, not media. Dotfiles are skipped in scan().
const SKIP = new Set(["lost+found", "#recycle", "@eaDir", "$RECYCLE.BIN", "System Volume Information"]);

const label = (i: MediaItem) => `${titled(i)} ${c.dim(`· ${imdb(i.imdbId)}`)}`;

// Compact: matched proposals are grouped per title, then per destination
// folder — a season pack is 10+ files with the same shape. --verbose lists
// every move.
const compact = (root: string, ps: Proposal[]) => {
  const moves = ps.flatMap((p) => p.moves);
  return [...Map.groupBy(moves, (m) => dirname(m.dst)).entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([dir, ms]) => {
      const sources = [...new Set(ms.map((m) => basename(relative(root, m.src).split(sep)[0] ?? "")))];
      const from =
        sources.length > 2
          ? `${sources.slice(0, 2).join(", ")} ${c.dim(`+${sources.length - 2} more`)}`
          : sources.join(", ");
      return `  ${c.bold(String(ms.length).padStart(3))} → ${relative(dirname(root), dir)}/\n      ${c.dim("from")} ${from}`;
    });
};

const verboseLines = (ps: Proposal[]) =>
  ps.flatMap((p) =>
    p.moves.map((m) => `  ${c.dim(relative(p.entry.root, m.src))}\n    → ${relative(dirname(p.entry.root), m.dst)}`),
  );

const skippedLines = (ps: Proposal[]) =>
  ps.flatMap((p) => p.skipped.map((s) => `  ${mark.skip} ${basename(s.file)} ${c.dim(`— ${s.reason}`)}`));

const heading = (p: Proposal, note = true) =>
  `${p.note === CONFLICT ? mark.skip : p.verified ? mark.ok : p.note === "already organized" ? mark.same : mark.ask} ${p.item ? c.bold(label(p.item)) : c.bold(basename(p.entry.path))}${note && p.note ? c.yellow(`  ${p.note}`) : ""}`;

const summarize = (p: Proposal, verbose: boolean) =>
  [heading(p), ...(verbose ? verboseLines([p]) : compact(p.entry.root, [p])), ...skippedLines([p])].join("\n");

// Review entries: the folder, what we read from it, and the best guess the
// metadata providers had — enough to decide whether -i is worth it.
const reviewLine = (p: Proposal) => {
  const best = p.candidates[0];
  const name = basename(p.entry.path);
  const parsed = norm(p.guess) === norm(name) ? [] : [`parsed ${c.bold(p.guess)}`];
  const guess = best
    ? `best guess ${label(best)}${p.candidates.length > 1 ? c.dim(` +${p.candidates.length - 1}`) : ""}`
    : c.dim(p.note ?? "no candidates");
  return `${mark.ask} ${name}\n    ${[...parsed, guess].join(c.dim("  ·  "))}${p.skipped.length ? `\n${skippedLines([p]).join("\n")}` : ""}`;
};

const sizeOf = (path: string) =>
  gb(attempt("organize", () => statSync(path, { throwIfNoEntry: false })?.size ?? 0).unwrapOr(0));

const conflictLine = (root: string, m: Move) =>
  `  ${mark.skip} ${relative(root, m.src)} ${c.dim(sizeOf(m.src))}\n    ${c.dim("library has")} ${relative(dirname(root), m.dst)} ${c.dim(sizeOf(m.dst))}`;

const conflictLines = (ps: Proposal[]) => ps.flatMap((p) => p.conflicts.map((m) => conflictLine(p.entry.root, m)));

const isReview = (p: Proposal) =>
  !p.verified && p.note !== "already organized" && p.note !== NO_MEDIA && p.note !== CONFLICT;

// Order: what needs nothing, what will happen, what needs you.
const report = (proposals: Proposal[], verbose: boolean) => {
  const organized = proposals.filter((p) => p.note === "already organized").map((p) => heading(p, false));
  const leftovers = proposals.filter((p) => p.note === NO_MEDIA).map((p) => `${mark.same} ${basename(p.entry.path)}`);
  const byItem = Map.groupBy(
    proposals.filter((p) => p.verified && p.moves.length > 0),
    (p) => p.item?.imdbId,
  );
  const verified = [...byItem.values()].flatMap((ps) => {
    const [first] = ps;
    return first
      ? [
          [heading(first), ...(verbose ? verboseLines(ps) : compact(first.entry.root, ps)), ...skippedLines(ps)].join(
            "\n",
          ),
        ]
      : [];
  });
  const unverified = proposals.filter(isReview).map(reviewLine);
  return [
    ...section("already organized", [organized.join("\n")].filter(Boolean)),
    ...section("will move", verified),
    ...section("leftover folders without media (will be removed)", [leftovers.join("\n")].filter(Boolean)),
    ...section("already in library as a different file (left alone)", conflictLines(proposals)),
    ...section("needs review", unverified),
  ].join("\n\n");
};

const ENTER_ID = Symbol("enter");

// Empty answer means skip; an unknown id is reported and skipped.
const askImdb = (meta: MetadataService, kind: Kind): RA<MediaItem | undefined> =>
  text("IMDb ID", {
    placeholder: "tt1234567  (empty to skip)",
    validate: (v) => (v === "" || isImdbId(v) ? undefined : "expected ttNNNNNNN"),
  }).andThen((id) =>
    isImdbId(id)
      ? meta.get(id, kind).andTee((item) => {
          if (!item) clack.log.error(`${id}: not found by any metadata provider`);
        })
      : okAsync(undefined),
  );

// Unmatched entries: pick from the metadata candidates or type an IMDb id,
// then re-plan with that identity.
const review = (ctx: Ctx, templates: Templates, unverified: Proposal[]): RA<Proposal[]> => {
  const meta = metaOf(ctx);
  return traverse(unverified, (p) => {
    console.log(`\n${summarize(p, ctx.verbose)}`);
    const chosen: RA<MediaItem | undefined> = p.candidates.length
      ? pick<MediaItem | typeof ENTER_ID | undefined>("Which is it?", [
          ...p.candidates.slice(0, 8).map((i) => ({ value: i, label: label(i), hint: i.overview?.slice(0, 60) })),
          { value: ENTER_ID, label: "enter IMDb ID…" },
          { value: undefined, label: "skip" },
        ]).andThen((v) => (v === ENTER_ID ? askImdb(meta, p.entry.kind) : okAsync(v)))
      : askImdb(meta, p.entry.kind);
    return chosen.andThen((item) =>
      item
        ? proposeAll(templates, meta, [{ ...p.entry, pinned: item }]).andTee((ps) => {
            for (const q of ps) console.log(summarize(q, ctx.verbose));
          })
        : okAsync<Proposal[]>([]),
    );
  }).map((ps) => ps.flat());
};

// Conflicts: one decision per file, attached to its proposal.
const resolveConflicts = (proposals: Proposal[]): RA<Proposal[]> =>
  traverse(proposals, (p) =>
    traverse(p.conflicts, (m) => {
      console.log(`\n${heading(p, false)}\n${conflictLine(p.entry.root, m)}`);
      return pick<Resolution["keep"] | undefined>("Which copy stays?", [
        { value: "library", label: "keep library copy", hint: "deletes this file" },
        { value: "this", label: "replace library copy with this file", hint: "deletes the library copy" },
        { value: undefined, label: "leave both" },
      ]).map((keep): Resolution[] => (keep ? [{ move: m, keep }] : []));
    }).map((rs) => ({ ...p, resolutions: rs.flat() })),
  );

const metaOf = (ctx: Ctx) => {
  const m = cached(ctx.db, metadataService(buildAdapters(ctx.config).metadata));
  return ctx.flags.refresh === true ? { ...m, get: m.fresh } : m;
};

const rootsOfCtx = (ctx: Ctx) => effectiveLibrary(ctx.config, ctx.db).unwrapOr(ctx.config.library);

export const organize: Command = {
  name: "organize",
  summary: "rename and move an existing library into the configured layout",
  args: "[movies|series]",
  description:
    "Scans the library roots, matches every folder or loose file against metadata and proposes moves into the naming template. Confident matches are applied; in a terminal the rest are reviewed one by one (pick a candidate or type an IMDb id), and files that already exist in the library as a different version are yours to keep, replace or leave. Each entry stays on the root (drive) it was found on. Never overwrites without asking, never writes outside the library roots.",
  options: {
    "dry-run": { type: "boolean", short: "n", default: false, description: "print the plan, move nothing" },
    yes: { type: "boolean", short: "y", default: false, description: "apply confident matches only, ask nothing" },
    refresh: { type: "boolean", default: false, description: "re-fetch metadata instead of using the local cache" },
    strategy: { type: "string", description: "move (default) | hardlink | copy" },
  },
  examples: ["skoop library organize --dry-run", "skoop library organize movies", "skoop library organize -y"],
  run: (ctx) => {
    const lib = rootsOfCtx(ctx);
    const templates = templatesFrom(ctx.config.naming);
    const meta = metaOf(ctx);
    const only = ctx.positionals[0];
    if (only !== undefined && only !== "movies" && only !== "series")
      return errAsync(usage(`expected movies or series, got ${only}`));
    const all: [string, Kind, string][] = [
      ...lib.movies.map((root): [string, Kind, string] => [root, "movie", "movies"]),
      ...lib.series.map((root): [string, Kind, string] => [root, "series", "series"]),
    ];
    const roots = all.filter(([, , name]) => only === undefined || only === name);
    const strategy = flag(ctx, "strategy") ?? "move";
    if (!isStrategy(strategy)) return errAsync(usage(`--strategy expects move, hardlink or copy, got ${strategy}`));
    const spin = isTty() ? clack.spinner() : undefined;
    // --json owns stdout; progress and warnings go to stderr.
    const log = ctx.json ? { step: console.error, warn: console.error, error: console.error } : clack.log;
    const progress = (done: number, total: number, e: { path: string }) =>
      spin?.message(`matching ${done + 1}/${total}  ${basename(e.path).slice(0, 60)}`);
    spin?.start("scanning");
    return settle(roots.map(([root, kind]) => scan(root, kind, SKIP).map((es) => ({ root, es }))))
      .andTee((scanned) => {
        spin?.stop(
          `${scanned.reduce((n, x) => n + x.es.length, 0)} entries in ${scanned.length} librar${scanned.length === 1 ? "y" : "ies"}`,
        );
        for (const { root, es } of scanned) log.step(`${root}: ${es.length} entries`);
        spin?.start("matching");
      })
      .map((scanned) => scanned.flatMap(({ es }) => es))
      .andThen((es) => proposeAll(templates, meta, es, progress))
      .andTee((ps) => {
        spin?.stop(`${ps.length} entries looked up`);
        if (!ctx.json) console.log();
      })
      .orTee(() => spin?.stop("failed"))
      .andThen((proposals) => {
        const verified = proposals.filter((p) => p.verified && p.moves.length > 0);
        const leftovers = proposals.filter((p) => p.note === NO_MEDIA);
        const unverified = proposals.filter(isReview);
        const conflictOnly = proposals.filter((p) => p.note === CONFLICT);
        const conflicts = proposals.reduce((n, p) => n + p.conflicts.length, 0);
        const organized = proposals.length - verified.length - unverified.length - conflictOnly.length;
        const interactive = ctx.flags.yes !== true && isTty();
        if (ctx.json && ctx.flags["dry-run"] === true) {
          console.log(JSON.stringify(proposals, null, 2));
          return okAsync(EXIT.ok);
        }
        console.log(report(proposals, ctx.verbose));
        console.log(
          `\n${c.green(`${verified.length} will move`)}, ${c.yellow(`${unverified.length} need review`)}, ${conflicts ? `${c.red(`${conflicts} conflict${conflicts === 1 ? "" : "s"} with library files`)}, ` : ""}${c.dim(`${organized} already organized`)}`,
        );
        const pending = unverified.length + conflicts;
        if (ctx.flags["dry-run"] === true) {
          const cmd = `skoop library organize${only ? ` ${only}` : ""}`;
          const hints = [
            ...(pending ? [`${cmd}      apply, then decide on the ${pending} above (asks in a terminal)`] : []),
            ...(verified.length ? [`${cmd} -y   apply the ${verified.length} confident moves only`] : []),
          ];
          if (hints.length) console.log(c.dim(`\nnext:\n  ${hints.join("\n  ")}`));
          return okAsync(EXIT.ok);
        }
        if (!interactive && pending)
          log.warn(
            `${pending} left untouched: ${unverified.length} need review, ${conflicts} conflict with library files.\nRun in a terminal without -y to decide, or tag a folder with [imdbid-ttNNNNNNN] to pin its match.`,
          );
        const reviewed = interactive ? review(ctx, templates, unverified) : okAsync<Proposal[]>([]);
        return reviewed
          .andThen((extra) =>
            interactive ? resolveConflicts([...verified, ...extra, ...conflictOnly]) : okAsync([...verified, ...extra]),
          )
          .andThen((decided) => {
            const todo = [
              ...decided.filter((p) => p.verified && (p.moves.length > 0 || p.resolutions.length > 0)),
              ...leftovers,
            ];
            spin?.start("moving");
            return apply(strategy, todo, (i, total, p, failure) =>
              failure
                ? log.error(`${basename(p.entry.path)}: ${failure}`)
                : spin?.message(`moving ${i + 1}/${total}  ${p.item ? label(p.item) : basename(p.entry.path)}`),
            ).andTee(() => spin?.stop("done"));
          })
          .andThen((outcomes) => {
            // Players learn about the new locations; a player being down
            // does not undo the moves.
            const placed = outcomes.flatMap((o) =>
              o.applied.filter((a) => a.strategy !== "exists" && a.strategy !== "dropped").map((a) => a.dst),
            );
            return (placed.length ? pipelineOf(ctx).refreshPlayers(placed) : okAsync(undefined)).map(() => outcomes);
          })
          .map((outcomes) => {
            for (const o of outcomes)
              emit(ctx.db, "organize.applied", {
                entry: o.proposal.entry.path,
                moved: o.applied.filter((a) => a.strategy !== "exists" && a.strategy !== "dropped").length,
                swept: o.swept,
                failure: o.failure,
              });
            const count = (k: Applied["strategy"]) =>
              outcomes.reduce((n, o) => n + o.applied.filter((a) => a.strategy === k).length, 0);
            const failed = outcomes.filter((o) => o.failure);
            const parts = [
              `${c.green(`${count("move") + count("hardlink") + count("copy")} files organized`)} across ${outcomes.length - failed.length} entries`,
              count("dedupe") ? `${count("dedupe")} duplicates removed` : "",
              count("repaired") ? `${count("repaired")} truncated copies repaired` : "",
              count("exists") ? c.yellow(`${count("exists")} skipped (different file already at destination)`) : "",
              count("dropped") ? `${count("dropped")} dropped in favour of the library copy` : "",
              count("replaced") ? `${count("replaced")} library copies replaced` : "",
              failed.length ? c.red(`${failed.length} entries failed`) : "",
              `${outcomes.filter((o) => o.swept).length} old folders removed`,
            ].filter(Boolean);
            print(ctx.json, outcomes, () => `\n${parts.join(", ")}`);
            return EXIT.ok;
          });
      });
  },
};
