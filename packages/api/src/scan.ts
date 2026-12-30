import { stat } from "node:fs/promises";
import { MediaInfo, type MediaItem, parse, type Probe, RESOLUTIONS } from "@skoop/contract";
import {
  type Db,
  episodeKey,
  filesOf,
  getItem,
  libraryEntries,
  log,
  type MediaFile,
  normalizeLanguage,
  type Pipeline,
  resolutionOf,
  PLAYABLE_CODECS,
} from "@skoop/core";
import { attemptAsync, okAsync, type RA, traverse } from "@skoop/std/result";
import * as v from "valibot";
import type * as T from "@skoop/contract";

const SCOPE = "scan";
const PROGRESS_MS = 1_000;

// ffprobe costs ~50 ms per file and its answer only changes when the file
// does, so results live in memory keyed by path, mtime and size, and on disk
// so a restart does not probe the whole library again.
export const probeCache = (probe: Probe, file: string | undefined) => {
  const cache = new Map<string, MediaInfo>();
  // Trust boundary: the file is ours, but a truncated write must not poison the map.
  const Stored = v.record(v.string(), MediaInfo);
  const loaded = file
    ? attemptAsync(SCOPE, Bun.file(file).json())
        .andThen(parse(SCOPE, Stored))
        // A cache written by an older daemon holds ffprobe's raw language codes.
        .map((raw) => {
          for (const [k, entry] of Object.entries(raw))
            cache.set(k, {
              ...entry,
              streams: entry.streams.map((s) => (s.lang ? { ...s, lang: normalizeLanguage(s.lang) } : s)),
            });
        })
        .orElse(() => okAsync(undefined))
    : okAsync(undefined);
  let dirty = false;
  const flush = () => {
    if (!file || !dirty) return;
    dirty = false;
    void Bun.write(file, JSON.stringify(Object.fromEntries(cache))).catch((e: unknown) =>
      log.warn("probe cache not saved", { file, err: e instanceof Error ? e.message : String(e) }),
    );
  };
  const timer = setInterval(flush, 30_000);

  const info = (path: string, s: { mtimeMs: number; size: number }): RA<MediaInfo | undefined> => {
    const id = `${path}:${s.mtimeMs}:${s.size}`;
    const hit = cache.get(id);
    if (hit) return okAsync(hit);
    return probe
      .streams(path)
      .orElse((e) => (log.failure(e), okAsync(undefined)))
      .map((r) => {
        if (r) {
          cache.set(id, r);
          dirty = true;
        }
        return r;
      });
  };

  return {
    ready: loaded,
    info,
    close: () => {
      clearInterval(timer);
      flush();
    },
  };
};
export type ProbeCache = ReturnType<typeof probeCache>;

// What a title's files add up to, for cards and filters.
const DOLBY = new Set(["ac3", "eac3", "truehd", "dts", "dts-hd"]);

export const summarize = (files: { file: MediaFile; size: number; info?: MediaInfo }[]): T.MediaSummary => {
  const videos = files.flatMap((f) => f.info?.streams.filter((s) => s.type === "video") ?? []);
  const audios = files.flatMap((f) => f.info?.streams.filter((s) => s.type === "audio") ?? []);
  const res = videos.map((s) => resolutionOf(s.height, s.width)).filter((r) => r !== undefined);
  const best = res.toSorted((a, b) => RESOLUTIONS.indexOf(a) - RESOLUTIONS.indexOf(b))[0];
  const sidecar = files.some((f) => f.file.sidecars.length > 0);
  const embedded = files.some((f) =>
    f.info?.streams.some((s) => s.type === "subtitle" && PLAYABLE_CODECS.has(s.codec)),
  );
  return {
    files: files.length,
    probed: files.filter((f) => f.info).length,
    sizeBytes: files.reduce((a, f) => a + f.size, 0),
    resolution: best,
    hdr: videos.some((s) => s.hdr !== undefined),
    dv: videos.some((s) => s.hdr === "dv"),
    video: [...new Set(videos.map((s) => s.codec))],
    audio: [...new Set(audios.map((a) => a.codec))],
    dolby: audios.some((a) => DOLBY.has(a.codec)),
    subs: sidecar && embedded ? "both" : sidecar ? "sidecar" : embedded ? "embedded" : "none",
  };
};

// One pass over the library: probe every file (cached), count episodes on
// disk against what has aired. Runs in the background; `download` answers from
// the last pass, `onProgress` fires as titles complete so the UI can fill in.
export const scanner = (
  pl: Pick<Pipeline, "lib"> & { meta: Pick<Pipeline["meta"], "episodes"> },
  db: Db,
  probes: ProbeCache,
  onProgress: () => void,
) => {
  const media = new Map<string, T.MediaSummary>();
  const episodes = new Map<string, T.EpisodeStats>();
  const extras = new Map<string, number>();
  let running: Promise<void> | undefined;

  const probeTitle = (item: MediaItem): RA<{ files: T.MediaSummary; extras: number }> =>
    filesOf(pl.lib, item).andThen((fs) =>
      traverse(fs, (f) =>
        attemptAsync(SCOPE, stat(f.path)).andThen((s) =>
          probes.info(f.path, s).map((info) => ({ file: f, size: s.size, info })),
        ),
      ).map((located) => ({
        files: summarize(located),
        // Extras are sibling videos that are not the feature (featurettes/, trailers).
        extras: item.kind === "movie" ? Math.max(0, fs.length - 1) : 0,
      })),
    );

  const countEpisodes = (item: MediaItem): RA<T.EpisodeStats | undefined> =>
    item.kind !== "series"
      ? okAsync(undefined)
      : pl.meta.episodes(item.imdbId).andThen((eps) =>
          filesOf(pl.lib, item).map((fs) => {
            const today = Temporal.Now.plainDateISO();
            const have = new Set(fs.map((f) => f.key));
            const aired = eps.filter((e) => e.aired !== undefined && Temporal.PlainDate.compare(e.aired, today) <= 0);
            const owned = aired.filter((e) => have.has(episodeKey(e.season, e.episode)));
            // From the files alone: metadata can lack an episode, or be down.
            const keys = fs.map((f) => f.key).toSorted();
            const latest = aired
              .flatMap((e) => (e.aired ? [e.aired] : []))
              .toSorted((a, b) => Temporal.PlainDate.compare(b, a))[0];
            return {
              aired: aired.length,
              owned: owned.length,
              seasons: new Set(eps.map((e) => e.season)).size,
              latestAired: latest?.toString(),
              firstOwned: keys.find((k) => !k.startsWith("S00")) ?? keys[0],
            };
          }),
        );

  const pass = async () => {
    const start = performance.now();
    await probes.ready;
    const entries = (await libraryEntries(pl.lib)).unwrapOr([]);
    let n = 0;
    // Each report rebuilds and pushes the whole library; a warm pass over a
    // big one finishes titles faster than that is worth doing.
    let reported = start;
    for (const e of entries) {
      const item = getItem(db, e.imdbId).unwrapOr(undefined);
      if (!item) continue;
      const p = await probeTitle(item);
      if (p.isOk()) {
        media.set(e.imdbId, p.value.files);
        extras.set(e.imdbId, p.value.extras);
      } else log.failure(p.error);
      const c = await countEpisodes(item);
      if (c.isOk() && c.value) episodes.set(e.imdbId, c.value);
      else if (c.isErr()) log.failure(c.error);
      n += 1;
      if (performance.now() - reported >= PROGRESS_MS) {
        reported = performance.now();
        onProgress();
      }
    }
    log.debug("library scanned", { titles: n, ms: Math.round(performance.now() - start) });
    onProgress();
  };

  return {
    // Coalesces: a run requested while one is going is answered by that run.
    run: () => {
      running ??= pass().finally(() => {
        running = undefined;
      });
      return running;
    },
    get: (imdbId: string) => ({ media: media.get(imdbId), episodes: episodes.get(imdbId), extras: extras.get(imdbId) }),
  };
};
