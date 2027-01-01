import { createReadStream, createWriteStream } from "node:fs";
import { link, mkdir, rename, rm, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { basename, dirname, join, normalize, relative, sep } from "node:path";
import type { MediaItem, Torrent, TorrentFile } from "@skoop/contract";
import { flush, flushDir, patient } from "../files";
import { inSpan } from "../telemetry";
import { isWithin, key, MOVIE } from "./library";
import { episodeRelPath, movieRelPath, type Templates } from "../vocabulary/naming";
import { parseRelease, standaloneEpisode, subtitleSuffix, isVideo, isSubtitle, extOf } from "../vocabulary/parse";
import {
  attemptAsync,
  err,
  errAsync,
  type Failure,
  fail,
  fromSafe,
  ok,
  okAsync,
  type R,
  type RA,
  ResultAsync,
  traverse,
} from "@skoop/std/result";

export const STRATEGIES = ["hardlink", "copy", "move"] as const;
export type Strategy = (typeof STRATEGIES)[number];
export const isStrategy = (s: string): s is Strategy => STRATEGIES.some((k) => k === s);

export type Move = { src: string; dst: string };

export type Plan = { moves: Move[]; skipped: { file: string; reason: string }[] };

const isSample = (f: string) => /(^|[\\/])(sample|proof)s?([\\/]|\.|$)/i.test(f) || /[. _-]sample[. _-]/i.test(f);

// Extras travel with the title into a `featurettes/` folder, which Jellyfin
// and Plex both pick up as bonus content.
const EXTRAS_DIR =
  /[\\/](featurettes?|extras?|bonus|behind[. _-]the[. _-]scenes|deleted[. _-]scenes|interviews?|trailers?)[\\/]/i;

// The one root an import writes into, chosen beforehand among its kind's roots.
export type Destination = { root: string; templates: Templates };

export type Episodes = { season: number; episodes: number[] };

// Resolve which episode a file inside a show release is, using the file name
// first and the release name (season packs) as context.
const episodeOf = (file: string, release: ReturnType<typeof parseRelease>): Episodes | undefined => {
  const p = parseRelease(basename(file));
  if (p.type === "episode" && p.season !== undefined) return { season: p.season, episodes: p.episodes };
  if (p.type === "episode" && release.season !== undefined) return { season: release.season, episodes: p.episodes };
  // A bare number is only trusted when the name carries no season tag at all;
  // "Show S06 - Gag Reel.mkv" must not become E06.
  const bare = /s\d{1,2}\b/i.test(basename(file)) ? undefined : standaloneEpisode(basename(file));
  return release.season !== undefined && bare !== undefined ? { season: release.season, episodes: [bare] } : undefined;
};

// The episode a file of a show release lands as, by the rules `planImport`
// places videos with; a multi-episode file answers its first.
export const episodeKeyOf = (releaseName: string, file: string): string | undefined => {
  if (isSample(file) || !isVideo(file) || EXTRAS_DIR.test(file)) return undefined;
  const ep = episodeOf(file, parseRelease(releaseName));
  const first = ep?.episodes[0];
  return ep && first !== undefined ? key(ep.season, first) : undefined;
};

// A movie release's film among its videos that are neither samples nor
// extras: the largest when sizes are known, else the shortest name — extras
// tend to be "Title - Featurette.mkv".
const filmOf = (videos: string[], sizeOf: (f: string) => number | undefined): string | undefined =>
  videos.toSorted((a, b) => (sizeOf(b) ?? -b.length) - (sizeOf(a) ?? -a.length))[0];

// A torrent's videos under the keys import gives them, by the same rules: a
// show's by `episodeKeyOf`, a movie's by `filmOf`; with each, the torrent's
// subtitles import places beside it. What a player can start on before the
// import.
export const videosOf = (
  item: MediaItem,
  t: Pick<Torrent, "name" | "downloadDir" | "files">,
): (TorrentFile & { key: string; subtitles: TorrentFile[] })[] => {
  const at = (f: TorrentFile) => join(t.downloadDir, f.path);
  const subs = t.files.filter((f) => isSubtitle(f.path) && !isSample(at(f)));
  const byPath = new Map(t.files.map((f) => [at(f), f]));
  const videos = [...byPath.keys()].filter((f) => isVideo(f) && !isSample(f) && !EXTRAS_DIR.test(f));
  if (item.kind === "series") {
    const release = parseRelease(t.name);
    const keyOf = (ep: Episodes | undefined) => ep?.episodes[0] !== undefined && key(ep.season, ep.episodes[0]);
    return t.files.flatMap((f) => {
      const k = episodeKeyOf(t.name, at(f));
      return k
        ? [{ ...f, key: k, subtitles: subs.filter((s) => keyOf(subtitleEpisodeOf(at(s), release, videos)) === k) }]
        : [];
    });
  }
  const film = filmOf(videos, (f) => byPath.get(f)?.bytes);
  const f = film === undefined ? undefined : byPath.get(film);
  return f ? [{ ...f, key: MOVIE, subtitles: subs }] : [];
};

// Subtitles need an explicit S00E00 in their own name or their parent folder
// ("Subs/<episode folder>/2_English.srt"); the bare number is a language
// index, not an episode.
const taggedEpisode = (name: string, release: ReturnType<typeof parseRelease>): Episodes | undefined => {
  const p = parseRelease(name);
  if (p.type !== "episode") return undefined;
  const season = p.season ?? release.season;
  return season === undefined ? undefined : { season, episodes: p.episodes };
};

// A subtitle tagged with no episode belongs to the release's only video.
const subtitleEpisodeOf = (sub: string, release: ReturnType<typeof parseRelease>, videos: string[]) =>
  taggedEpisode(basename(sub), release) ??
  taggedEpisode(basename(dirname(sub)), release) ??
  (videos.length === 1 && videos[0] ? episodeOf(videos[0], release) : undefined);

// Already at the target, possibly with a collision counter ("….2.srt"). `dst`
// comes from join, so `src` is normalized to the same separators first.
const inPlace = (src: string, dst: string) => {
  const at = normalize(src);
  return at === dst || at.replace(/\.\d+(\.[^.]+)$/, "$1") === dst;
};

const unique = (dst: string, taken: Set<string>) => {
  const pick = (n: number): string => {
    const candidate = n === 1 ? dst : dst.replace(/(\.[^.]+)$/, `.${n}$1`);
    return taken.has(candidate) ? pick(n + 1) : candidate;
  };
  return pick(1);
};

const withExt = (path: string, extension: string) => path.replace(/\.[^.]+$/, `.${extension}`);

export type PlanInput = { files: string[]; sizeOf?: (f: string) => number | undefined };

export const planImport = (
  { root, templates }: Destination,
  item: MediaItem,
  releaseName: string,
  files: string[],
  sizeOf: PlanInput["sizeOf"] = () => undefined,
): Plan => {
  const release = parseRelease(releaseName);
  const media = files.filter((f) => !isSample(f));
  const extras = media.filter((f) => isVideo(f) && EXTRAS_DIR.test(f));
  const videos = media.filter((f) => isVideo(f) && !EXTRAS_DIR.test(f));
  const subs = media.filter(isSubtitle);

  const target = (ep: Episodes | undefined, extension: string): R<string> => {
    if (item.kind === "movie") return ok(join(root, movieRelPath(templates, { item, ext: extension })));
    return ep
      ? ok(join(root, episodeRelPath(templates, { item, ext: extension, season: ep.season, episodes: ep.episodes })))
      : err(fail("import", "cannot tell which episode this is"));
  };

  // The title's folder is whatever the template puts above the file; probe it
  // with a placeholder so extras can be placed even when no video is present.
  const probe = target({ season: 1, episodes: [1] }, "mkv").unwrapOr(root);
  const itemRoot = join(root, relativeFirstSegment(root, probe));
  const hasFolder = itemRoot !== probe;

  const film = filmOf(videos, sizeOf);
  const mainVideos = item.kind === "movie" ? videos.filter((v) => v === film) : videos;
  const movieExtras = item.kind === "movie" ? videos.filter((v) => !mainVideos.includes(v)) : [];

  const taken = new Set<string>();
  const claim = (dst: string) => {
    const u = unique(dst, taken);
    taken.add(u);
    return u;
  };
  const skip = (plan: Plan, file: string, reason: string): Plan => ({
    ...plan,
    skipped: [...plan.skipped, { file, reason: `${reason} (${basename(file)})` }],
  });
  const move = (plan: Plan, src: string, dst: string): Plan => ({
    ...plan,
    moves: [...plan.moves, { src, dst: claim(dst) }],
  });

  const videoPlan = mainVideos.reduce<Plan>(
    (plan, video) =>
      target(item.kind === "movie" ? undefined : episodeOf(video, release), extOf(video)).match(
        (dst) => move(plan, video, dst),
        (f) => skip(plan, video, f.message),
      ),
    { moves: [], skipped: [] },
  );

  // Subtitles resolve their own destination, so a folder holding only
  // subtitles (videos moved earlier) still gets organized.
  const subTarget = (sub: string): R<string> => {
    const ep = item.kind === "movie" ? undefined : subtitleEpisodeOf(sub, release, videos);
    if (item.kind !== "movie" && !ep) return err(fail("import", "cannot tell which episode this subtitle is"));
    return target(ep, extOf(sub)).map((dst) =>
      withExt(dst, `${subtitleSuffix(sub).slice(1)}${subtitleSuffix(sub) && "."}${extOf(sub)}`),
    );
  };
  const wanted = subs.map((sub) => ({ sub, dst: subTarget(sub) }));
  // Language-less subtitles share a target and get numbered; those already
  // sitting at a numbered slot keep it so a re-run is a no-op.
  const settled = wanted.filter(({ sub, dst }) => dst.isOk() && inPlace(sub, dst.value));
  const subPlan = [...settled, ...wanted.filter((w) => !settled.includes(w))].reduce<Plan>(
    (plan, { sub, dst }) =>
      dst.match(
        (d) => move(plan, sub, settled.some((s) => s.sub === sub) ? sub : d),
        (f) => skip(plan, sub, f.message),
      ),
    videoPlan,
  );

  return [...extras, ...movieExtras].reduce<Plan>(
    (plan, extra) =>
      hasFolder
        ? move(plan, extra, join(itemRoot, "featurettes", basename(extra)))
        : skip(plan, extra, "no title folder for extras"),
    subPlan,
  );
};

const relativeFirstSegment = (root: string, path: string) => relative(root, path).split(sep)[0] ?? "";

const SCOPE = "import";
const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const errno = (f: Failure) =>
  f.cause instanceof Error && "code" in f.cause && typeof f.cause.code === "string" ? f.cause.code : undefined;

// One that cannot be looked at is not one that is missing: a rename onto it would replace it.
export const exists = (p: string): RA<boolean> =>
  fs(stat(p))
    .map(() => true)
    .orElse((f) => (["ENOENT", "ENOTDIR"].includes(errno(f) ?? "") ? okAsync(false) : errAsync(f)));

const unlinkSource = (m: Move): RA<void> => fs(patient(() => rm(m.src)));

// A truncated destination is a verified prefix of the source (see `relation`);
// only the rest is copied. Multi-GB copies across a mount are the ones that get killed.
const finishCopy = (m: Move): RA<void> =>
  fs(Bun.file(m.dst).stat()).andThen((sd) =>
    fs(pipeline(createReadStream(m.src, { start: sd.size }), createWriteStream(m.dst, { flags: "a" }))),
  );

const sizeOf = (path: string) => fs(Bun.file(path).stat()).map((s) => s.size);

// Under a name of its own until it is whole and on disk: Windows gives a copy its full size
// before its bytes, so one cut short under the final name passes for another file, the user's,
// and the source goes. A part a killed run left is picked up where it stopped.
const copy = (m: Move): RA<Strategy> => {
  const part: Move = { src: m.src, dst: `${m.dst}.part` };
  return (
    exists(part.dst)
      .andThen((there) => (there ? relation(part.src, part.dst) : okAsync<Relation>("different")))
      .andThen((rel): RA<unknown> => {
        if (rel === "same") return okAsync(undefined);
        return rel === "truncated"
          ? finishCopy(part)
          : fs(rm(part.dst, { force: true }).then(() => Bun.write(part.dst, Bun.file(part.src))));
      })
      .andThen(() => fs(flush(part.dst)))
      .andThen(() => ResultAsync.combine([sizeOf(part.src), sizeOf(part.dst), exists(m.dst)]))
      .andThen(([want, got, taken]) => {
        if (want !== got) return errAsync(fail(SCOPE, `${m.dst}: ${got} of ${want} bytes were copied`));
        if (taken) return errAsync(fail(SCOPE, `${m.dst}: appeared while its copy was made`));
        return fs(patient(() => rename(part.dst, m.dst)));
      })
      .map((): Strategy => "copy")
      // The next pass goes on with the part, but not on a disk it fills.
      .orElse((f) =>
        errno(f) === "ENOSPC"
          ? fromSafe(Promise.allSettled([rm(part.dst, { force: true })])).andThen(() => errAsync(f))
          : errAsync(f),
      )
  );
};
const copyThenUnlink = (m: Move): RA<Strategy> => copy(m).andThen((s) => unlinkSource(m).map(() => s));

const fallbackOn = (codes: string[], fallback: () => RA<Strategy>) => (f: Failure) =>
  codes.includes(errno(f) ?? "") ? fallback() : errAsync(f);
// Only a filesystem boundary justifies copying under `move`; a permission
// problem must surface, not turn into a silent multi-GB copy.
const CROSS_DEVICE = ["EXDEV"];
// A hardlink needs one filesystem that has them: FAT and exFAT refuse with
// EPERM (Linux), ENOTSUP (macOS) or EISDIR (Windows). The copy leaves the source alone, so
// falling back on Linux's ambiguous EPERM loses nothing.
const NO_LINK = ["EXDEV", "EPERM", "ENOTSUP", "EOPNOTSUPP", "EISDIR"];

// How a client renames a file it goes on sharing (Downloader.moveFile).
export type MoveShared = (m: Move) => RA<void>;

const place = (strategy: Strategy, m: Move, moveShared?: MoveShared): RA<Strategy> =>
  fs(mkdir(dirname(m.dst), { recursive: true })).andThen(() => {
    if (strategy === "move")
      return fs(patient(() => rename(m.src, m.dst)))
        .map((): Strategy => "move")
        .orElse(fallbackOn(CROSS_DEVICE, () => copyThenUnlink(m)));
    if (strategy === "hardlink")
      return (
        fs(patient(() => link(m.src, m.dst)))
          .map((): Strategy => "hardlink")
          .orElse(
            fallbackOn(NO_LINK, () =>
              moveShared
                ? moveShared(m)
                    .map((): Strategy => "move")
                    .orElse(fallbackOn(CROSS_DEVICE, () => copy(m)))
                : copy(m),
            ),
          )
          // As a copy is: a drive pulled out soon after would keep the name and lose the film.
          .andThrough((s) =>
            s === "hardlink" ? fs(flush(m.src).then(() => flushDir(dirname(m.dst)))) : okAsync(undefined),
          )
      );
    return copy(m);
  });

const chunk = (path: string, start: number, end: number) =>
  fs(Bun.file(path).slice(start, end).arrayBuffer()).map((buf) => Buffer.from(buf));

const WINDOW = 65536;

// Same size and identical last 64 KB: a finished copy from an interrupted run.
// Smaller and byte-identical over the destination's last 64 KB: a truncated
// copy of this very source. Anything else is a different file.
export type Relation = "same" | "truncated" | "different";

export const relation = (src: string, dst: string): RA<Relation> =>
  fs(Promise.all([Bun.file(src).stat(), Bun.file(dst).stat()])).andThen(([ss, sd]) => {
    if (sd.size > ss.size || sd.size === 0) return okAsync<Relation>("different");
    const start = Math.max(0, sd.size - WINDOW);
    return chunk(src, start, sd.size)
      .andThen((a) => chunk(dst, start, sd.size).map((b) => a.equals(b)))
      .map((same): Relation => (!same ? "different" : sd.size === ss.size ? "same" : "truncated"));
  });

export type Applied = Move & { strategy: Strategy | "dedupe" | "repaired" | "exists" | "dropped" | "replaced" };

// A span per file: a hardlink is instant, a copy across a mount takes minutes.
const applyOne = (strategy: Strategy, m: Move, moveShared?: MoveShared): RA<Applied> =>
  inSpan("place", { attributes: { "file.path": m.dst, "file.size": Bun.file(m.src).size } }, (span) =>
    converge(strategy, m, moveShared).andTee((a) => span.setAttribute("skoop.import.strategy", a.strategy)),
  );
// Re-runnable: whatever state a previous, possibly killed, run left behind
// converges to "source gone, destination complete".
const converge = (strategy: Strategy, m: Move, moveShared?: MoveShared): RA<Applied> =>
  exists(m.dst).andThen((there) => {
    if (!there) return place(strategy, m, moveShared).map((s): Applied => ({ ...m, strategy: s }));
    return relation(m.src, m.dst).andThen((rel): RA<Applied> => {
      if (rel === "same")
        return (strategy === "move" ? unlinkSource(m) : okAsync(undefined)).map(() => ({
          ...m,
          strategy: "dedupe",
        }));
      if (rel === "truncated")
        return finishCopy(m)
          .andThen(() => fs(flush(m.dst)))
          .andThen(() => (strategy === "move" ? unlinkSource(m) : okAsync(undefined)))
          .map(() => ({ ...m, strategy: "repaired" }));
      return okAsync({ ...m, strategy: "exists" });
    });
  });

// Never overwrite: a different file at the destination is the user's.
// Sequential on purpose: these are multi-GB files on one disk.
export const applyPlan = (strategy: Strategy, plan: Plan, roots: string[], moveShared?: MoveShared): RA<Applied[]> => {
  const inside = plan.moves.every((m) => roots.some((r) => m.dst !== r && isWithin(m.dst, r)));
  if (!inside) return errAsync(fail(SCOPE, "refusing to write outside library roots"));
  return traverse(plan.moves, (m) => applyOne(strategy, m, moveShared));
};
