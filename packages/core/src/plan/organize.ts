import { readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { patient } from "../files";
import { log } from "../log";
import type { Kind, MediaItem, MetadataService } from "@skoop/contract";
import { type Applied, applyPlan, exists, type Move, planImport, relation, type Strategy } from "./import";
import { imdbTag, walk, walkAll } from "./library";
import { pickConfident, rankMatches } from "../vocabulary/match";
import type { Templates } from "../vocabulary/naming";
import { parseRelease, isVideo, isSubtitle } from "../vocabulary/parse";
import {
  attemptAsync,
  errAsync,
  fromSafe,
  okAsync,
  pool,
  present,
  type RA,
  ResultAsync,
  settle,
  traverse,
} from "@skoop/std/result";

// One unit of organizing: a top-level entry in a library root (a release
// folder or a loose file) with the media files under it. It is organized
// within that root: a title is never moved to another drive. `pinned` is an
// identity chosen by the user and bypasses matching.
export type Entry = { root: string; kind: Kind; path: string; files: string[]; pinned?: MediaItem };

export type Proposal = {
  entry: Entry;
  guess: string;
  item?: MediaItem;
  candidates: MediaItem[];
  best?: { score: number; reasons: string[] };
  moves: Move[];
  // Destination holds a different file. Left alone unless resolved.
  conflicts: Move[];
  resolutions: Resolution[];
  skipped: { file: string; reason: string }[];
  verified: boolean;
  note?: string;
};

export type Resolution = { move: Move; keep: "library" | "this" };

const isMedia = (f: string) => isVideo(f) || isSubtitle(f);

const SCOPE = "organize";
const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

// Folders always count (a media-less one is a leftover to sweep); a loose
// non-media file is none of our business.
const entryFor = (root: string, kind: Kind, e: { name: string; isDirectory(): boolean }): RA<Entry | undefined> => {
  const path = join(root, e.name);
  return (e.isDirectory() ? walk(path) : okAsync([path])).map((found) => {
    const files = found.filter(isMedia);
    return e.isDirectory() || files.length ? { root, kind, path, files } : undefined;
  });
};

// Filesystem and NAS artifacts, not media. Dotfiles are skipped too.
const SKIP = new Set(["lost+found", "#recycle", "@eaDir", "$RECYCLE.BIN", "System Volume Information"]);

export const scan = (root: string, kind: Kind): RA<Entry[]> =>
  fs(readdir(root, { withFileTypes: true }))
    .andThen((entries) =>
      fromSafe(
        Promise.all(
          entries
            .filter((e) => !SKIP.has(e.name) && !e.name.startsWith("."))
            // readdir order is the filesystem's: sorted on APFS, hashed on ext4.
            .toSorted((a, b) => (a.name < b.name ? -1 : 1))
            .map((e) => entryFor(root, kind, e).unwrapOr(undefined)),
        ),
      ),
    )
    .map(present);

export type Scanned = { root: string; kind: Kind; entries: Entry[] };

// The library's roots, or those of one kind or the one root asked for. A root
// that cannot be read is left out, not fatal.
export const scanLibrary = (
  lib: { movies: string[]; series: string[] },
  only: { kind?: Kind; root?: string } = {},
): RA<Scanned[]> =>
  settle(
    [
      ...lib.movies.map((root): [string, Kind] => [root, "movie"]),
      ...lib.series.map((root): [string, Kind] => [root, "series"]),
    ]
      .filter(([root, kind]) => (only.kind ?? kind) === kind && (only.root ?? root) === root)
      .map(([root, kind]) => scan(root, kind).map((entries) => ({ root, kind, entries }))),
  );

// Idempotency: an entry whose every file already sits at its target path is
// already organized and produces no moves.
const settled = (moves: Move[]) => moves.every((m) => m.src === m.dst);

const parseEntry = (entry: Entry) => {
  const fromDir = parseRelease(basename(entry.path));
  const fromFile = parseRelease(basename(entry.files[0] ?? entry.path));
  const dirUseless = /^(www\.|\[)/i.test(basename(entry.path)) || fromDir.title.length < 2;
  return dirUseless || (fromDir.type === "unknown" && fromFile.type !== "unknown") ? fromFile : fromDir;
};

export const NO_MEDIA = "no media";
export const CONFLICT = "different file already in library";

// No destination means no conflict; an unreadable one is left alone too.
const conflicting = (m: Move) =>
  fs(Bun.file(m.dst).stat())
    .andThen(() => relation(m.src, m.dst))
    .map((rel) => rel === "different")
    .unwrapOr(false);

// A folder in a library root without a single video or subtitle is a
// leftover (nfo, artwork, sample) — removed on apply, nothing to match.
export const propose = (templates: Templates, meta: MetadataService, entry: Entry): RA<Proposal> => {
  if (entry.files.length === 0)
    return okAsync({
      entry,
      guess: basename(entry.path),
      candidates: [],
      moves: [],
      conflicts: [],
      resolutions: [],
      skipped: [],
      verified: false,
      note: NO_MEDIA,
    });
  const parsed = parseEntry(entry);
  const tagged = imdbTag(basename(entry.path));
  type Found = { item?: MediaItem; candidates: MediaItem[]; best?: Proposal["best"] };
  const lookup: RA<Found> = entry.pinned
    ? okAsync({ item: entry.pinned, candidates: [entry.pinned] })
    : tagged
      ? meta.get(tagged, entry.kind).map((item) => ({ item, candidates: item ? [item] : [] }))
      : meta.search(parsed.title, entry.kind).map((found) => {
          const ranked = rankMatches(parsed.title, parsed.year, found);
          const top = ranked[0];
          return {
            item: pickConfident(ranked),
            candidates: ranked.map((m) => m.item),
            best: top ? { score: top.score, reasons: top.reasons } : undefined,
          };
        });
  const guess = `${parsed.title}${parsed.year ? ` (${parsed.year})` : ""}`;
  return lookup.andThen(({ item, candidates, best }) => {
    const empty = { entry, guess, candidates, best, moves: [], conflicts: [], resolutions: [], skipped: [] };
    if (!item) return okAsync({ ...empty, verified: false, note: "no confident match" });
    const plan = planImport({ root: entry.root, templates }, item, basename(entry.path), entry.files);
    const pending = plan.moves.filter((m) => m.src !== m.dst);
    return fromSafe(Promise.all(pending.map(async (m) => [m, await conflicting(m)] as const))).map((checked) => {
      const moves = checked.filter(([, c]) => !c).map(([m]) => m);
      const conflicts = checked.filter(([, c]) => c).map(([m]) => m);
      return {
        ...empty,
        item,
        moves,
        conflicts,
        verified: plan.skipped.length === 0 && plan.moves.length > 0,
        note: settled(plan.moves) ? "already organized" : conflicts.length && !moves.length ? CONFLICT : undefined,
      };
    });
  });
};

export type Progress = (started: number, total: number, entry: Entry) => void;

// Metadata lookups are network-bound; a few in flight keeps every provider
// under its rate limit while hiding most of the latency.
const LOOKUPS_IN_FLIGHT = 4;

export const proposeAll = (
  templates: Templates,
  meta: MetadataService,
  entries: Entry[],
  onProgress: Progress = () => {},
): RA<Proposal[]> =>
  pool(entries, LOOKUPS_IN_FLIGHT, (e, i) =>
    okAsync(onProgress(i, entries.length, e))
      .andThen(() => propose(templates, meta, e))
      .orElse((f) => {
        log.warn("organize: metadata lookup failed", { path: e.path, scope: f.scope, err: f.message });
        return okAsync<Proposal>({
          entry: e,
          guess: basename(e.path),
          candidates: [],
          moves: [],
          conflicts: [],
          resolutions: [],
          skipped: [],
          verified: false,
          note: "metadata lookup failed",
        });
      }),
  );

// After a move the old release folder is left with nfo/txt/samples; remove it
// only when nothing we consider media remains.
// Sweeping does not depend on what this run did: an old folder that holds no
// media any more is done, whichever run got it there. Files still reported as
// "exists" are the user's other version and keep the folder alive.
export const sweep = (entry: Entry, applied: Applied[]): RA<boolean> =>
  fs(Bun.file(entry.path).stat())
    .map((s) => s.isDirectory())
    .orElse(() => okAsync(false))
    .andThen((isDir) => {
      if (!isDir || applied.some((a) => a.strategy === "exists")) return okAsync(false);
      return walkAll(entry.path).andThen((left) =>
        left.some(isMedia)
          ? okAsync(false)
          : fs(patient(() => rm(entry.path, { recursive: true, force: true }))).map(() => true),
      );
    })
    // What was moved is moved, whether or not its old folder would go.
    .orElse((f) => (applied.length > 0 ? (log.failure(f), okAsync(false)) : errAsync(f)));

export type Outcome = { proposal: Proposal; applied: Applied[]; swept: boolean; failure?: string };

// What apply acts on: a confident match with something to move or resolve,
// or a leftover folder to sweep.
export const applicable = (p: Proposal) =>
  (p.verified && (p.moves.length > 0 || p.resolutions.length > 0)) || p.note === NO_MEDIA;

// Files that ended up somewhere new; "exists" and "dropped" left the library as it was.
export const placed = (o: Outcome) => o.applied.filter((a) => a.strategy !== "exists" && a.strategy !== "dropped");

export type ApplyProgress = (done: number, total: number, p: Proposal, failure?: string) => void;

// A resolved conflict is the user's explicit call: "library" drops this copy,
// "this" makes room so the move goes through as a normal placement. The
// library's copy only stands aside for it, until `settleAside`.
type Resolved = { moves: Move[]; dropped: Applied[] };
const aside = (path: string) => `${path}.replaced`;

// The library's copy goes once its replacement is there, and comes back when it is not.
const settleAside = (p: Proposal): RA<void> =>
  traverse(
    p.resolutions.filter((r) => r.keep === "this"),
    ({ move: { dst } }) =>
      ResultAsync.combine([exists(dst), exists(aside(dst))]).andThen(([replacement, held]) =>
        held ? fs(patient(() => (replacement ? rm(aside(dst)) : rename(aside(dst), dst)))) : okAsync(undefined),
      ),
  ).map(() => undefined);

const resolve = (p: Proposal): RA<Resolved> =>
  p.resolutions.reduce<RA<Resolved>>(
    (acc, { move, keep }) =>
      acc.andThen(({ moves, dropped }): RA<Resolved> => {
        if (keep === "library") {
          const gone: Applied = { ...move, strategy: "dropped" };
          // Not when the library's copy went meanwhile: this one is then the last.
          return fs(stat(move.dst))
            .andThen(() => fs(patient(() => rm(move.src))))
            .map(() => ({ moves, dropped: [...dropped, gone] }));
        }
        return fs(patient(() => rename(move.dst, aside(move.dst)))).map(() => ({ moves: [...moves, move], dropped }));
      }),
    okAsync({ moves: p.moves, dropped: [] }),
  );

// One entry at a time; a failing entry is reported and the rest continue.
export const apply = (strategy: Strategy, proposals: Proposal[], onProgress: ApplyProgress = () => {}): RA<Outcome[]> =>
  traverse(proposals, (proposal, i) => {
    onProgress(i, proposals.length, proposal);
    const replaced = new Set(proposal.resolutions.filter((r) => r.keep === "this").map((r) => r.move.src));
    return resolve(proposal)
      .andThen(({ moves, dropped }) =>
        applyPlan(strategy, { moves, skipped: proposal.skipped }, [proposal.entry.root]).map((applied) => [
          ...dropped,
          ...applied.map((a): Applied => (replaced.has(a.src) ? { ...a, strategy: "replaced" } : a)),
        ]),
      )
      .andThen((applied) =>
        settleAside(proposal)
          .orElse((f) => okAsync(log.failure(f)))
          .map(() => applied),
      )
      .orElse((f) =>
        settleAside(proposal)
          .orElse((g) => okAsync(log.failure(g, "error")))
          .andThen(() => errAsync(f)),
      )
      .andThen((applied) => sweep(proposal.entry, applied).map((swept) => ({ proposal, applied, swept })))
      .orElse((f) => {
        onProgress(i, proposals.length, proposal, f.message);
        return okAsync<Outcome>({ proposal, applied: [], swept: false, failure: f.message });
      });
  });

export const describeMove = (root: string, m: Move) =>
  `${relative(root, m.src)}\n      → ${relative(dirname(root), m.dst)}`;
