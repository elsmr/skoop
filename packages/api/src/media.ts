import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  type Keyframes,
  isSdh,
  type MediaInfo,
  type Probe,
  type Stream,
  type MediaItem,
  type Skip,
  type TorrentReader,
} from "@skoop/contract";
import {
  decodeSubtitle,
  filesOf,
  type InflightFile,
  inSpan,
  listable,
  type MediaFile as CoreFile,
  log,
  looks,
  type Pipeline,
  PLAYABLE_CODECS,
  segments,
  SpanStatusCode,
  startSpan,
  TEXT_CODECS,
  readKeyframes,
  nudgeTiming,
  readSkips,
  readTiming,
  readTrickplay,
  recordProcess,
  type TimingTrack,
  type TrickplayInfo,
  trickplayPaths,
} from "@skoop/core";
import { type Body, hls, type Layout } from "./hls";
import { loopback, rangeResponse } from "./loopback";
import { parseVtt, scaleVtt, vttSegment } from "./vtt";
import type { ProbeCache } from "./scan";
import {
  attemptAsync,
  errAsync,
  type Failure,
  fail,
  fromSafe,
  okAsync,
  ResultAsync,
  type RA,
  traverse,
} from "@skoop/std/result";
import type * as T from "@skoop/contract";

const SCOPE = "media";
const TEXT_SIDECARS = new Set(["srt", "vtt", "ass", "ssa"]);

// RFC 6381 strings for the master's CODECS attribute. Without it a Cast
// device opens its source buffers for H.264/AAC and rejects anything else.
const AUDIO_CODECS: Record<string, string> = {
  aac: "mp4a.40.2",
  ac3: "ac-3",
  eac3: "ec-3",
  opus: "opus",
  flac: "flac",
  mp3: "mp4a.40.34",
  truehd: "mlpa",
  dts: "dtsc",
};
const H264_PROFILES: Record<string, string> = {
  Baseline: "42",
  "Constrained Baseline": "42",
  Main: "4D",
  High: "64",
  "High 10": "6E",
};
const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
const videoCodec = (s: Stream): string | undefined => {
  const ten = s.pixFmt?.includes("10") ?? false;
  if (s.codec === "h264") return `avc1.${H264_PROFILES[s.profile ?? ""] ?? "64"}00${hex2(s.level ?? 41)}`;
  if (s.codec === "hevc") return `hvc1.${s.profile === "Main 10" ? "2.4" : "1.6"}.L${s.level ?? 153}.B0`;
  if (s.codec === "av1") return `av01.0.${String(s.level ?? 8).padStart(2, "0")}M.${ten ? "10" : "08"}`;
  if (s.codec === "vp9") return ten ? "vp09.02.10.10" : "vp09.00.10.08";
  return undefined;
};
export const hlsCodecs = (video: Stream | undefined, audio: Stream | undefined, aac: boolean): string | undefined => {
  const v = video && videoCodec(video);
  const a = audio && (aac ? AUDIO_CODECS.aac : AUDIO_CODECS[audio.codec]);
  return v ? [v, a].filter(Boolean).join(",") : undefined;
};
// The remux declares plain HEVC (a dvcC box needs `-strict unofficial`), so
// Dolby Vision's RPU (NAL 62) and enhancement layer (NAL 63) are invisible to
// every player and poison to some hardware decoders, which show black. They
// go, leaving the HDR10/HLG base layer the record says stands on its own.
// Profile 5 has no such base layer and is left as it is; a probe cached
// before the record was read is treated as compatible, which every remux is.
export const stripsDolbyVision = (video: Stream | undefined): boolean =>
  video?.codec === "hevc" && video.hdr === "dv" && video.dv?.compat !== 0;

// Embedded subtitle tracks are demuxed in windows this long; the web player asks in the same units.
const WINDOW = 600;
// A file still downloading is offered for play once this much of it can be listed.
const HEAD_SECONDS = 10;
// The follower's reads; a read resolves once all of it is on disk.
const FOLLOW_CHUNK = 1 << 20;
// How often the files still downloading are checked for still being so.
const SWEEP_MS = 10_000;
// How long after its first sight a file still downloading waits for its
// subtitles before it is offered for play without them.
const SUBTITLES_WAIT_MS = 10_000;
// How long a file still downloading may arrive slower than it plays before
// its client is asked for more peers.
const SLOW_MS = 30_000;

// `token`: the bearer the playlist was fetched with; segment URIs repeat it.
// `sub`: the subtitle track the master playlist marks DEFAULT, so a TV that
// takes the stream over starts with what the viewer had on. `text: false`
// leaves the subtitle renditions out, for a player that draws its own.
export type HlsOptions = {
  viewer: string;
  audio?: number;
  aac: boolean;
  token?: string;
  sub?: string;
  text: boolean;
  // Carried into every playlist and segment URL, so a native player's requests are one trace.
  trace?: string;
};

// Serving a library file to a browser. Paths never come from the client: a
// title + key is resolved under the library roots on every request, or
// among the title's files still downloading.
export const media = (
  pl: Pick<Pipeline, "lib" | "inflight" | "inflightIndexes" | "reindex">,
  item: (id: MediaItem["imdbId"]) => RA<MediaItem>,
  probes: ProbeCache,
  probe: Pick<Probe, "streams" | "keyframesFromCues">,
) => {
  const ffmpeg = Bun.which("ffmpeg") ?? undefined;
  const running = new Set<Bun.Subprocess>();
  const reads = loopback();

  // `input` is what ffmpeg and ffprobe open: the path, or for a file still
  // downloading (`inflight`) a loopback URL. `id` names the bytes for caches.
  type Located = CoreFile & {
    id: string;
    input: string;
    inflight?: InflightFile;
    size: number;
    mtimeMs: number;
    info?: MediaInfo;
    trickplay?: TrickplayInfo;
    skips?: Skip[];
    timing?: Record<string, TimingTrack>;
    manual?: Record<string, number>;
    indexed: boolean;
    offset?: number;
  };

  // Written by the enrichers, or built here while the file downloads; absent until then.
  type Index = Pick<Keyframes, "offset" | "times" | "positions">;
  const keyframesOf = (f: Located): RA<Index> => {
    const have: RA<Index | undefined> = f.inflight ? okAsync(indexes.get(f.id)) : readKeyframes(f.path);
    return have.andThen((k) =>
      k ? okAsync(k) : errAsync(fail("not-found", `${basename(f.path)} has no keyframe index yet`)),
    );
  };

  // stat, the probe and four sidecar JSONs per file; a season's worth adds up.
  const locate = (f: CoreFile, withInfo: boolean): RA<Located> =>
    inSpan("locate", { attributes: { "file.path": f.path, "skoop.with_info": withInfo } }, () =>
      locateFile(f, withInfo),
    );
  const locateFile = (f: CoreFile, withInfo: boolean): RA<Located> =>
    attemptAsync(SCOPE, stat(f.path)).andThen((s) => {
      const base = { ...f, id: `${f.path}:${s.size}`, input: f.path, size: s.size, mtimeMs: s.mtimeMs, indexed: false };
      return withInfo
        ? ResultAsync.combine([
            probes.info(f.path, s),
            readTrickplay(f.path),
            readKeyframes(f.path),
            readSkips(f.path),
            readTiming(f.path),
          ]).map(([info, trickplay, kf, sk, tm]) => ({
            ...base,
            info,
            trickplay,
            skips: sk?.skips,
            timing: tm?.tracks,
            manual: tm?.manual,
            indexed: kf !== undefined,
            offset: kf?.offset,
          }))
        : okAsync(base);
    });

  // What is known of each file still downloading, by its id: the probe, how
  // far its bytes run unbroken from the start, when it was first seen and
  // whether its subtitles are staged, the tasks under way and every reader
  // open on it. Each is found in the background from the first sight
  // of the file, so no request waits for pieces. The keyframe index is kept
  // by the pipeline, which hands it to the library file at import.
  type Watched = {
    id: string;
    item: MediaItem;
    info?: MediaInfo;
    front: number;
    since: number;
    paced: { at: number; front: number };
    subtitled: boolean;
    busy: Set<string>;
    readers: Set<TorrentReader>;
  };
  const watched = new Map<string, Watched>();
  const indexes = pl.inflightIndexes;

  // A file no longer downloading (imported, removed, the switch turned off)
  // is dropped within SWEEP_MS: closing its readers fails every read waiting
  // on its pieces, and with them the loopback requests and ffmpeg runs.
  const sweeper: { timer?: ReturnType<typeof setInterval> } = {};
  const drop = (id: string) => {
    const w = watched.get(id);
    watched.delete(id);
    indexes.delete(id);
    reads.forget(id);
    for (const r of w?.readers ?? []) void r.close().catch(() => {});
  };
  const sweep = () => {
    if (watched.size === 0) {
      clearInterval(sweeper.timer);
      sweeper.timer = undefined;
      return;
    }
    const titles = new Map([...watched.values()].map((w) => [w.item.imdbId, w.item]));
    for (const title of titles.values())
      void pl
        .inflight(title)
        .map((files) => {
          const live = new Set(files.map((f) => f.id));
          for (const [id, w] of watched) if (w.item.imdbId === title.imdbId && !live.has(id)) drop(id);
        })
        .orTee(log.failure);
  };

  // Every reader on the file, and on the torrent's subtitles staged beside
  // it, is opened through its entry, so dropping the entry closes them all.
  const locateInflight = (title: MediaItem, d: InflightFile): Located => {
    const seen = watched.get(d.id);
    const w = seen ?? {
      id: d.id,
      item: title,
      front: 0,
      since: Date.now(),
      paced: { at: Date.now(), front: 0 },
      subtitled: false,
      busy: new Set(),
      readers: new Set(),
    };
    if (!seen) void d.reannounce().orTee(log.failure);
    watched.set(d.id, w);
    sweeper.timer ??= setInterval(sweep, SWEEP_MS);
    const open = (path?: string, opts?: { background?: boolean }): RA<TorrentReader> =>
      d.open(path, opts).map((r) => {
        const tracked: TorrentReader = { ...r, close: () => (w.readers.delete(tracked), r.close()) };
        w.readers.add(tracked);
        return tracked;
      });
    const kf = indexes.get(d.id);
    return {
      key: d.key,
      path: d.path,
      sidecars: d.sidecars,
      id: d.id,
      input: reads.url(d.id, open),
      inflight: { ...d, open },
      size: d.bytes,
      mtimeMs: 0,
      info: w.info,
      indexed: kf !== undefined,
      offset: kf?.offset,
    };
  };
  const frontOf = (f: Located) => watched.get(f.id)?.front ?? 0;

  // One run of each per file at a time, tried again on the next sight when
  // `retry` says the failure may pass. A run that fails because its file was
  // dropped is no failure.
  const once = (task: string, w: Watched, retry: (e: Failure) => boolean, run: () => RA<unknown>) => {
    if (w.busy.has(task)) return;
    w.busy.add(task);
    void run().orTee((e) => {
      if (watched.get(w.id) !== w) return;
      log.failure(e);
      if (retry(e)) w.busy.delete(task);
    });
  };
  const always = () => true;
  const never = () => false;
  // The file's cues do not change, so an index they refuse (a failure of the
  // index's own, without a thrown cause) is not tried again: the file plays
  // once imported. One that failed opening or reading the file may yet work.
  const thrown = (e: Failure) => e.cause !== undefined;

  // The follower walks the file from its first byte and drops what it
  // reads: while it is open the client fetches the pieces after it first,
  // and how far it has got is all a playlist may list. In the background, so
  // the player's own reads after a seek come first.
  const walk = (w: Watched, inflight: InflightFile): RA<void> =>
    inflight.open(undefined, { background: true }).andThen((r) => {
      const go = async (): Promise<Failure | undefined> => {
        for (let at = w.front; at < inflight.bytes;) {
          const got = await r.read(at, Math.min(FOLLOW_CHUNK, inflight.bytes - at));
          if (got.isErr()) return got.error;
          if (got.value.length === 0) return undefined;
          at += got.value.length;
          w.front = at;
        }
        return undefined;
      };
      return fromSafe(go().finally(() => r.close())).andThen((e) => (e ? errAsync(e) : okAsync(undefined)));
    });

  const touch = (f: Located) => {
    const inflight = f.inflight;
    const w = watched.get(f.id);
    if (!inflight || !w) return;
    once("probe", w, always, () =>
      probe.streams(f.input).map((info) => {
        if (info) w.info = info;
      }),
    );
    once("index", w, thrown, () =>
      inflight
        .open()
        .andThen((r) => probe.keyframesFromCues(f.input, r))
        .andThen((k) => {
          if (!k) return errAsync(fail(SCOPE, "ffprobe or ffmpeg not found"));
          if (watched.get(w.id) === w) indexes.set(w.id, k);
          return okAsync(undefined);
        }),
    );
    once("follow", w, always, () => walk(w, inflight));
    pace(w, inflight);
    // Not tried again: providers ration downloads, and play waits no longer.
    once("subtitles", w, never, () =>
      inflight.stageSubtitles(f.input, inflight.open).andTee(subtitled(w)).orTee(subtitled(w)),
    );
  };
  // Paced over SLOW_MS of sights; a span much longer than that had nobody
  // asking. Before the probe the rate it plays at is unknown, and a file not
  // probed in that long is arriving too slowly anyway.
  const pace = (w: Watched, inflight: InflightFile) => {
    const now = Date.now();
    const { at, front } = w.paced;
    if (now - at < SLOW_MS) return;
    w.paced = { at: now, front: w.front };
    const plays = w.info?.duration ? inflight.bytes / w.info.duration : Infinity;
    const arrives = ((w.front - front) * 1000) / (now - at);
    if (now - at < 2 * SLOW_MS && w.front < inflight.bytes && arrives < plays)
      void inflight.reannounce().orTee(log.failure);
  };
  const subtitled = (w: Watched) => () => {
    w.subtitled = true;
  };

  // The segments of a file and how many of them can be served now: all of a
  // library file's, those of a file still downloading whose bytes are here.
  type Laid = { layout: Layout; listed: number };
  const arrange = (f: Located, kf: Index, duration: number): Laid => {
    const layout = { offset: kf.offset, times: kf.times, segments: segments(kf, duration) };
    const listed = f.inflight ? listable(kf, layout.segments, frontOf(f), f.size) : layout.segments.length;
    return { layout, listed };
  };
  const ready = (f: Located): boolean => {
    const kf = indexes.get(f.id);
    const duration = f.info?.duration;
    const w = watched.get(f.id);
    if (!kf || duration === undefined || !w) return false;
    if (!w.subtitled && Date.now() - w.since < SUBTITLES_WAIT_MS) return false;
    const { layout, listed } = arrange(f, kf, duration);
    return listed === layout.segments.length || (layout.segments[listed - 1]?.end ?? 0) >= HEAD_SECONDS;
  };

  const timingOf = (f: Located, key: string): T.SubtitleTrack["timing"] => {
    const t = f.timing?.[key] ?? { offset: 0, rate: 1 };
    const manual = f.manual?.[key];
    return t.offset !== 0 || t.rate !== 1 || manual !== undefined
      ? { offset: t.offset, rate: t.rate, ...(manual !== undefined ? { manual } : {}) }
      : undefined;
  };
  // The timing.json key of a track id: sidecars by file name, embedded by stream index.
  const timingKey = (f: Located, id: string): string | undefined => {
    const side = /^s(\d+)$/.exec(id);
    if (!side) return view(f).subtitles.some((t) => t.id === id) ? id : undefined;
    const sidecar = f.sidecars[Number(side[1])];
    return sidecar && basename(sidecar.path);
  };
  const nudge = (imdbId: MediaItem["imdbId"], key: string, id: string, seconds: number): RA<T.SubtitleTrack> =>
    one(imdbId, key, true).andThen((f) => {
      const k = timingKey(f, id);
      if (k === undefined || f.inflight) return errAsync(fail("not-found", `${key} has no subtitle ${id}`));
      return nudgeTiming(f.path, k, seconds).andThen((tm) => {
        const track = view({ ...f, timing: tm.tracks, manual: tm.manual }).subtitles.find((t) => t.id === id);
        return track ? okAsync(track) : errAsync(fail("not-found", `${key} has no subtitle ${id}`));
      });
    });

  const view = (f: Located): T.MediaFile => {
    const streams = f.info?.streams ?? [];
    // Each track with its timing.json key.
    const sidecars = f.sidecars.flatMap((s, i): [T.SubtitleTrack, string][] =>
      TEXT_SIDECARS.has(extname(s.path).slice(1).toLowerCase())
        ? [
            [
              {
                id: `s${i}`,
                source: "sidecar",
                codec: extname(s.path).slice(1).toLowerCase(),
                lang: s.lang,
                forced: s.flag === "forced",
                sdh: s.flag === "sdh",
                timing: timingOf(f, basename(s.path)),
              },
              basename(s.path),
            ],
          ]
        : [],
    );
    const embedded = streams
      .filter((s) => s.type === "subtitle" && PLAYABLE_CODECS.has(s.codec))
      .map((s): [T.SubtitleTrack, string] => [
        {
          id: `e${s.index}`,
          source: "embedded",
          codec: s.codec,
          lang: s.lang,
          title: s.title,
          forced: s.forced,
          sdh: isSdh(s),
          timing: timingOf(f, `e${s.index}`),
        },
        `e${s.index}`,
      ]);
    const keyed = [...sidecars, ...embedded];
    const subtitles = keyed.map(([t, key]) => {
      const guess = looks(
        f.timing?.[key],
        keyed.filter(([o]) => o.lang === t.lang).map(([, k]) => f.timing?.[k]),
      );
      return { ...t, forced: t.forced || guess.forced, sdh: t.sdh || (!t.forced && guess.sdh) };
    });
    return {
      key: f.key,
      name: basename(f.path),
      container: extname(f.path).slice(1).toLowerCase(),
      size: f.size,
      duration: f.info?.duration,
      probed: f.info !== undefined,
      indexed: f.indexed,
      offset: f.offset,
      video: streams.find((s) => s.type === "video"),
      audio: streams.filter((s) => s.type === "audio"),
      subtitles,
      trickplay: f.trickplay && { interval: f.trickplay.interval, cols: f.trickplay.cols, rows: f.trickplay.rows },
      skips: f.skips ?? [],
      ...(f.inflight ? { downloading: { downloaded: f.inflight.doneBytes, ready: ready(f) } } : {}),
    };
  };

  // A title's files: the library's, then those still downloading under a
  // key the library does not have yet. Listing them is what a title page
  // does, so that is when a downloading file starts on its way to ready.
  const files = (imdbId: MediaItem["imdbId"]): RA<T.MediaFile[]> =>
    item(imdbId).andThen((i) =>
      filesOf(pl.lib, i)
        .andThen((fs) => traverse(fs, (f) => locate(f, true)))
        .andThen((located) =>
          pl.inflight(i).map((inflight) => {
            const more = inflight.filter((f) => !located.some((l) => l.key === f.key)).map((f) => locateInflight(i, f));
            more.forEach(touch);
            return [...located, ...more].map(view);
          }),
        ),
    );

  // Every segment request comes through here: the library answers without
  // asking the client, which is asked only for a key the library lacks.
  const one = (imdbId: MediaItem["imdbId"], key: string, withInfo: boolean): RA<Located> =>
    item(imdbId).andThen((i) =>
      filesOf(pl.lib, i).andThen((fs) => {
        const f = fs.find((x) => x.key === key);
        if (f) return locate(f, withInfo);
        return pl.inflight(i).andThen((inflight) => {
          const d = inflight.find((x) => x.key === key);
          if (!d) return errAsync(fail("not-found", `${imdbId} has no ${key}`));
          const located = locateInflight(i, d);
          touch(located);
          return okAsync(located);
        });
      }),
    );

  // Range is handled by Bun for a Bun.file body; a file still downloading is
  // read through its client, each read waiting for its pieces.
  const file = (imdbId: MediaItem["imdbId"], key: string, download: boolean, range: string | null): RA<Response> =>
    one(imdbId, key, false).andThen((f) => {
      const headers: Record<string, string> = download
        ? { "Content-Disposition": `attachment; filename="${encodeURIComponent(basename(f.path))}"` }
        : {};
      return f.inflight
        ? f.inflight.open().map((r) => rangeResponse(r, range, headers))
        : okAsync(new Response(Bun.file(f.path), { headers }));
    });

  // The path of one trickplay sheet, if it has been generated.
  const sheet = (imdbId: MediaItem["imdbId"], key: string, n: number): RA<string> =>
    one(imdbId, key, false).andThen((f) => {
      const jpg = trickplayPaths(f.path).sheet(n);
      return attemptAsync(SCOPE, Bun.file(jpg).exists()).andThen((ok) =>
        ok ? okAsync(jpg) : errAsync(fail("not-found", `${key} has no trickplay sheet ${n}`)),
      );
    });

  // Remux to fragmented MP4 on the fly, from the keyframe before `ss`: video
  // copied, audio copied or encoded to stereo AAC when the browser cannot
  // decode it. `-copyts` with the negative-timestamp fixups off and
  // `frag_discont` keeps the file's own timeline in every fragment, so runs
  // started anywhere agree; `-output_ts_offset` lifts it by the reorder delay
  // so the first frame's decode time is zero, not below. `-noaccurate_seek`
  // keeps ffmpeg from trimming audio to `-ss`, which would merge the first
  // two GOPs into one fragment. `delay_moov` because E-AC-3 cannot be
  // described in a moov written up front.
  const remuxArgs = (f: Located, offset: number, o: { ss?: number; audio?: number; aac: boolean }) => {
    const video = f.info?.streams.find((s) => s.type === "video");
    const hevc = video?.codec === "hevc";
    return [
      "-v",
      "error",
      "-nostdin",
      "-noaccurate_seek",
      ...(o.ss !== undefined ? ["-ss", String(o.ss)] : []),
      "-i",
      f.input,
      "-map",
      "0:v:0",
      "-map",
      o.audio === undefined ? "0:a:0?" : `0:${o.audio}`,
      "-sn",
      "-dn",
      // Chapters would otherwise become a text track browsers choke on.
      "-map_chapters",
      "-1",
      "-c:v",
      "copy",
      // Safari only recognises HEVC in MP4 under the hvc1 tag.
      ...(hevc ? ["-tag:v", "hvc1"] : []),
      ...(stripsDolbyVision(video) ? ["-bsf:v", "filter_units=remove_types=62|63"] : []),
      ...(o.aac ? ["-c:a", "aac", "-ac", "2", "-b:a", "192k"] : ["-c:a", "copy"]),
      "-copyts",
      "-avoid_negative_ts",
      "disabled",
      ...(offset > 0 ? ["-output_ts_offset", String(offset)] : []),
      "-movflags",
      "frag_keyframe+delay_moov+default_base_moof+frag_discont",
      "-use_editlist",
      "0",
      "-f",
      "mp4",
      "pipe:1",
    ];
  };

  // Segment layout of a file: pure, from the index and the probed duration.
  const layoutOf = (f: Located): RA<Laid> =>
    keyframesOf(f).andThen((kf) => {
      const duration = f.info?.duration;
      if (duration === undefined) return errAsync(fail(SCOPE, `${basename(f.path)} has no duration`));
      return okAsync(arrange(f, kf, duration));
    });

  const query = (o: HlsOptions) => {
    const p = new URLSearchParams({ s: o.viewer });
    if (o.audio !== undefined) p.set("audio", String(o.audio));
    if (o.aac) p.set("aac", "");
    if (o.sub) p.set("sub", o.sub);
    if (!o.text) p.set("notext", "");
    if (o.token) p.set("access_token", o.token);
    if (o.trace) p.set("traceparent", o.trace);
    return p.toString();
  };
  const m3u8 = (lines: string[]) =>
    new Response(`${lines.join("\n")}\n`, {
      headers: { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" },
    });
  // RFC 8216 §4.3.3.1: each duration rounded to the nearest integer must not
  // exceed it, so round, not ceil: a 6.005 s run is a 6 s target.
  const targetDuration = (l: Layout) => Math.round(Math.max(...l.segments.map((s) => s.end - s.start)));

  // The master: one video rendition and the text tracks as subtitle
  // renditions, which is how a TV taking the stream over gets them.
  const master = (imdbId: MediaItem["imdbId"], key: string, o: HlsOptions): RA<Response> =>
    one(imdbId, key, true).andThen((f) =>
      layoutOf(f).map(({ layout: l }) => {
        const q = query(o);
        // Image tracks (PGS) have no HLS form; the page decodes those itself.
        const tracks = o.text
          ? view(f).subtitles.filter((t) => TEXT_CODECS.has(t.codec) || t.source === "sidecar")
          : [];
        const quote = (s: string) => `"${s.replace(/"/g, "")}"`;
        const names = new Set<string>();
        const renditions = tracks.map((t) => {
          const base = [t.lang ?? t.title ?? t.id, t.sdh ? "SDH" : undefined, t.forced ? "forced" : undefined]
            .filter(Boolean)
            .join(" ");
          const name = names.has(base) ? `${base} (${t.id})` : base;
          names.add(name);
          return [
            "#EXT-X-MEDIA:TYPE=SUBTITLES",
            'GROUP-ID="subs"',
            `NAME=${quote(name)}`,
            ...(t.lang ? [`LANGUAGE=${quote(t.lang)}`] : []),
            `DEFAULT=${t.id === o.sub ? "YES" : "NO"}`,
            "AUTOSELECT=YES",
            `FORCED=${t.forced ? "YES" : "NO"}`,
            ...(t.sdh ? ['CHARACTERISTICS="public.accessibility.describes-music-and-sound"'] : []),
            `URI=${quote(`subs/${t.id}/index.m3u8?${q}`)}`,
          ].join(",");
        });
        const bandwidth = Math.round((f.size * 8) / (f.info?.duration ?? l.segments.at(-1)?.end ?? 1));
        const streams = f.info?.streams ?? [];
        const video = streams.find((s) => s.type === "video");
        const audio =
          o.audio === undefined ? streams.find((s) => s.type === "audio") : streams.find((s) => s.index === o.audio);
        const codecs = hlsCodecs(video, audio, o.aac);
        return m3u8([
          "#EXTM3U",
          "#EXT-X-VERSION:7",
          "#EXT-X-INDEPENDENT-SEGMENTS",
          ...renditions,
          [
            `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth}`,
            ...(codecs ? [`CODECS="${codecs}"`] : []),
            ...(video?.width && video.height ? [`RESOLUTION=${video.width}x${video.height}`] : []),
            ...(renditions.length ? ['SUBTITLES="subs"'] : []),
          ].join(","),
          `index.m3u8?${q}`,
        ]);
      }),
    );

  // A library file's playlist declares every segment up front from the
  // index, so a player can seek anywhere before a byte of video has been
  // remuxed. A file still downloading gets an EVENT playlist of the segments
  // whose bytes are here, growing as they arrive and ending once the whole
  // file has; players reload it on their own, so no request waits.
  const mediaPlaylist = ({ layout: l, listed }: Laid, ext: string, head: string[], q: string) =>
    m3u8([
      "#EXTM3U",
      "#EXT-X-VERSION:7",
      `#EXT-X-TARGETDURATION:${targetDuration(l)}`,
      `#EXT-X-PLAYLIST-TYPE:${listed === l.segments.length ? "VOD" : "EVENT"}`,
      ...head,
      ...l.segments
        .slice(0, listed)
        .flatMap((s, n) => [`#EXTINF:${(s.end - s.start).toFixed(3)},`, `${n}.${ext}?${q}`]),
      ...(listed === l.segments.length ? ["#EXT-X-ENDLIST"] : []),
    ]);

  const playlist = (imdbId: MediaItem["imdbId"], key: string, o: HlsOptions): RA<Response> =>
    one(imdbId, key, true)
      .andThen(layoutOf)
      .map((laid) => {
        const q = query(o);
        return mediaPlaylist(laid, "m4s", ["#EXT-X-INDEPENDENT-SEGMENTS", `#EXT-X-MAP:URI="init.mp4?${q}"`], q);
      });

  // A subtitle rendition follows the video's segments one for one.
  const subtitlePlaylist = (imdbId: MediaItem["imdbId"], key: string, id: string, o: HlsOptions): RA<Response> =>
    one(imdbId, key, true)
      .andThen(layoutOf)
      .map((laid) => mediaPlaylist(laid, "vtt", [], query(o)));

  // Embedded tracks come out of the file in windows; a segment takes the
  // window it starts in and, when it runs past it, the next.
  const subtitleSegment = (
    imdbId: MediaItem["imdbId"],
    key: string,
    id: string,
    n: number,
    signal: AbortSignal,
  ): RA<Response> =>
    one(imdbId, key, true).andThen((f) =>
      layoutOf(f).andThen(({ layout: l, listed }) => {
        const seg = n < listed ? l.segments[n] : undefined;
        if (!seg) return errAsync(fail("not-found", `no segment ${n}`));
        const windows = id.startsWith("e")
          ? [...new Set([Math.floor(seg.start / WINDOW), Math.floor(seg.end / WINDOW)])].map((w) => ({
              from: w * WINDOW,
              to: (w + 1) * WINDOW,
            }))
          : [{ from: 0, to: Number.POSITIVE_INFINITY }];
        // A TV applies no offset of its own; the measured offset and the nudge are baked in here.
        const tm = view(f).subtitles.find((t) => t.id === id)?.timing;
        const shift = (tm?.offset ?? 0) + (tm?.manual ?? 0);
        return traverse(windows, (w) => subtitleText(f, key, id, w, signal)).map(
          (texts) =>
            new Response(
              vttSegment(
                texts.flatMap(parseVtt).map((c) => ({ ...c, start: c.start + shift, end: c.end + shift })),
                seg,
                l.offset,
              ),
              { headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "no-store" } },
            ),
        );
      }),
    );

  const runs = hls((t: { f: Located; layout: Layout }, o) =>
    spawn(ffmpeg ?? "ffmpeg", remuxArgs(t.f, t.layout.offset, o)),
  );

  // `from` is a player resuming a segment it lost mid-way (Media3 does; browsers do not).
  const mp4 = (bytes: Uint8Array<ArrayBuffer>, from = 0) =>
    from > 0 && from < bytes.length
      ? new Response(bytes.subarray(from), {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Cache-Control": "no-store",
            "Content-Range": `bytes ${from}-${bytes.length - 1}/${bytes.length}`,
          },
        })
      : new Response(bytes, { headers: { "Content-Type": "video/mp4", "Cache-Control": "no-store" } });

  // A segment streams without a length. A player resuming mid-segment asks
  // from the byte it reached, which needs the whole to answer with a range;
  // that is the segment handed out last, already whole.
  const served = async (body: Body, from: number): Promise<Response> =>
    from > 0 ? mp4(new Uint8Array(await new Response(body).arrayBuffer()), from) : mp4body(body);
  const mp4body = (body: Body) =>
    new Response(body, { headers: { "Content-Type": "video/mp4", "Cache-Control": "no-store" } });

  // Finding a file walks its title's folder and reads its sidecars, and a
  // player asks for a segment every few seconds; the answer holds for as
  // long as one stat says the file is the one it was. A file still
  // downloading is never kept: what it can list grows.
  const PLAYING_MAX = 32;
  const playing = new Map<string, { f: Located } & Laid>();
  const still = (hit: ({ f: Located } & Laid) | undefined) =>
    hit === undefined
      ? okAsync(undefined)
      : attemptAsync(SCOPE, stat(hit.f.path))
          .map((s) => (s.size === hit.f.size && s.mtimeMs === hit.f.mtimeMs ? hit : undefined))
          .orElse(() => okAsync(undefined));
  const remuxable = (imdbId: MediaItem["imdbId"], key: string): RA<{ f: Located } & Laid> => {
    const id = `${imdbId}:${key}`;
    return still(playing.get(id)).andThen((hit) =>
      hit
        ? okAsync(hit)
        : one(imdbId, key, true).andThen((f) =>
            layoutOf(f).map((laid) => {
              if (f.inflight) return { f, ...laid };
              playing.delete(id);
              playing.set(id, { f, ...laid });
              const [oldest] = playing.keys();
              if (playing.size > PLAYING_MAX && oldest !== undefined) playing.delete(oldest);
              return { f, ...laid };
            }),
          ),
    );
  };

  // A file the HLS runs can remux, keyed for reuse across requests. Segment
  // `n` must be listed: a run never waits on bytes still downloading.
  const target = (imdbId: MediaItem["imdbId"], key: string, o: HlsOptions, n: number) =>
    ffmpeg === undefined
      ? errAsync(fail(SCOPE, "ffmpeg not found"))
      : remuxable(imdbId, key).andThen(({ f, layout, listed }) =>
          n < listed
            ? okAsync({ key: f.id, file: { f, layout }, audio: o.audio, aac: o.aac, layout })
            : errAsync(fail("not-found", `no segment ${n}`)),
        );

  const init = (imdbId: MediaItem["imdbId"], key: string, o: HlsOptions): RA<Response> =>
    target(imdbId, key, o, 0).andThen((t) => runs.init(o.viewer, t).map(mp4));

  const segment = (
    imdbId: MediaItem["imdbId"],
    key: string,
    o: HlsOptions,
    n: number,
    signal: AbortSignal,
    from = 0,
  ): RA<Response> =>
    target(imdbId, key, o, n).andThen((t) =>
      runs.segment(o.viewer, t, n, signal).andThen((body) => attemptAsync(SCOPE, served(body, from))),
    );

  // ffmpeg tied to a request (killed when the client goes away) or to an HLS
  // run (killed by it); stderr logged when it dies on its own.
  const spawn = (bin: string, args: string[], signal?: AbortSignal) => {
    const proc = Bun.spawn([bin, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const name = basename(bin);
    const start = performance.now();
    // Lives as long as the process: an HLS run outlasts the request that started it.
    const span = startSpan(name, { attributes: { "process.executable.name": name, "skoop.scope": SCOPE } });
    log.debug("spawn", { scope: SCOPE, pid: proc.pid, cmd: [name, ...args] });
    running.add(proc);
    const stop = () => proc.kill();
    signal?.addEventListener("abort", stop, { once: true });
    void fromSafe(proc.exited).map((code) => {
      running.delete(proc);
      signal?.removeEventListener("abort", stop);
      const ms = Math.round(performance.now() - start);
      const failed = code !== 0 && !signal?.aborted && !proc.killed;
      span.setAttribute("skoop.killed", proc.killed);
      recordProcess(span, name, code, ms / 1000, proc.resourceUsage());
      if (failed) span.setStatus({ code: SpanStatusCode.ERROR, message: `${name} exited ${code}` });
      span.end();
      if (failed)
        void fromSafe(new Response(proc.stderr).text().catch(() => "")).map((e) =>
          log.warn(`${name} failed`, { scope: SCOPE, pid: proc.pid, code, ms, stderr: e.trim() }),
        );
      else log.debug("spawn.exit", { scope: SCOPE, pid: proc.pid, code, ms, killed: proc.killed });
    });
    return proc;
  };

  // A sidecar is served whole. An embedded track is demuxed for a window of
  // the file only — `-ss` seeks by index, so the read is the window's share
  // of the file, not all of it — with absolute cue times (`-copyts`) so the
  // client can lay cues on the file timeline as the viewer gets there. Text
  // goes out as WebVTT, PGS as the raw SUP stream the client decodes.
  // Windows are cached per file version.
  const subtitle = (
    imdbId: MediaItem["imdbId"],
    key: string,
    id: string,
    w: { from: number; to: number },
    signal: AbortSignal,
  ): RA<Response> =>
    one(imdbId, key, true)
      .andThen((f) => subtitleBody(f, key, id, w, signal))
      .map(
        ({ body, text }) =>
          new Response(body, {
            headers: { "Content-Type": text ? "text/vtt; charset=utf-8" : "application/octet-stream" },
          }),
      );

  // The text of a text track for a window, for the HLS renditions.
  const subtitleText = (
    f: Located,
    key: string,
    id: string,
    w: { from: number; to: number },
    signal: AbortSignal,
  ): RA<string> =>
    subtitleBody(f, key, id, w, signal).andThen(({ body, text }) =>
      text ? okAsync(new TextDecoder().decode(body)) : errAsync(fail("not-found", `${key} ${id} is not a text track`)),
    );

  const subtitleBody = (
    f: Located,
    key: string,
    id: string,
    w: { from: number; to: number },
    signal: AbortSignal,
  ): RA<{ body: Uint8Array<ArrayBuffer>; text: boolean }> => {
    // A measured rate is applied here, so every player sees a track that
    // runs at the video's speed; the offset stays theirs to apply.
    const rate = view(f).subtitles.find((t) => t.id === id)?.timing?.rate ?? 1;
    const side = /^s(\d+)$/.exec(id);
    if (side) {
      const sidecar = f.sidecars[Number(side[1])];
      if (!sidecar) return errAsync(fail("not-found", `${key} has no subtitle ${id}`));
      return attemptAsync(SCOPE, Bun.file(sidecar.path).bytes()).map((bytes) => ({
        body: new TextEncoder().encode(
          scaleVtt(toVtt(decodeSubtitle(bytes), extname(sidecar.path).slice(1).toLowerCase()), rate),
        ),
        text: true,
      }));
    }
    const embedded = /^e(\d+)$/.exec(id);
    const track = f.info?.streams.find((t) => t.type === "subtitle" && String(t.index) === embedded?.[1]);
    if (!embedded || !track || !PLAYABLE_CODECS.has(track.codec) || ffmpeg === undefined)
      return errAsync(fail("not-found", `${key} has no playable subtitle ${id}`));
    const text = TEXT_CODECS.has(track.codec);
    return listedEnd(f).andThen((end) => {
      // Snapped to WINDOW so the cache holds one entry per window, not per
      // query. The window is video time; the track's own clock runs 1/rate.
      const from = Math.floor(Math.max(0, w.from) / WINDOW) * WINDOW;
      const to = Math.min(Math.ceil(w.to / WINDOW) * WINDOW, from + 2 * WINDOW, end);
      if (to <= from) return okAsync({ body: new Uint8Array(), text });
      const cacheKey = `${f.id}:${id}:${from}:${to}:${rate}`;
      const hit = extracted.get(cacheKey);
      if (hit) return okAsync({ body: hit, text });
      const proc = spawn(
        ffmpeg,
        [
          "-v",
          "error",
          "-nostdin",
          ...(from > 0 ? ["-ss", String(from / rate)] : []),
          "-copyts",
          "-i",
          f.inflight ? `${f.input}?below=${frontOf(f)}` : f.input,
          "-map",
          `0:${embedded[1]}`,
          "-to",
          String(to / rate),
          ...(text ? ["-f", "webvtt"] : ["-c", "copy", "-f", "sup"]),
          "pipe:1",
        ],
        signal,
      );
      return attemptAsync(SCOPE, new Response(proc.stdout).bytes()).map((raw) => {
        const body = text && rate !== 1 ? new TextEncoder().encode(scaleVtt(new TextDecoder().decode(raw), rate)) : raw;
        extracted.set(cacheKey, body);
        return { body, text };
      });
    });
  };
  // How far into a file a request may read: a file still downloading only
  // up to its listed segments. The time alone does not stop ffmpeg, which
  // reads on to the track's next packet however far that is, so it is also
  // given the file as ending at the download front.
  const listedEnd = (f: Located): RA<number> =>
    f.inflight
      ? layoutOf(f).map(({ layout, listed }) => layout.segments[listed - 1]?.end ?? 0)
      : okAsync(Number.POSITIVE_INFINITY);
  const extracted = new Map<string, Uint8Array<ArrayBuffer>>();

  const close = () => {
    runs.close();
    for (const p of running) p.kill();
    clearInterval(sweeper.timer);
    for (const id of watched.keys()) drop(id);
    reads.stop();
  };

  // The player asks this of a file without its keyframe index. A library
  // file has its essential enrichers queued; one still downloading is
  // indexed here, which finding it has already set off.
  const reindex = (imdbId: MediaItem["imdbId"], key: string): RA<{ queued: number }> =>
    item(imdbId).andThen((i) =>
      one(imdbId, key, false).andThen((f) => (f.inflight ? okAsync({ queued: 1 }) : pl.reindex(i, key))),
    );

  return {
    files,
    file,
    reindex,
    sheet,
    master,
    playlist,
    init,
    segment,
    subtitle,
    subtitlePlaylist,
    subtitleSegment,
    nudge,
    close,
    // ffmpeg processes serving viewers right now.
    active: () => running.size,
  };
};

// SRT differs from WebVTT in the header, the decimal comma and the optional
// cue numbers; ASS/SSA dialogue lines are flattened to text. Style tags the
// two formats share (<i>, <b>) pass through.
export const toVtt = (text: string, ext: string): string => {
  const body = text.replace(/^\uFEFF/, "");
  if (ext === "vtt") return body;
  if (ext === "ass" || ext === "ssa") return assToVtt(body);
  const cues = body
    .split(/\n{2,}/)
    .map((block) =>
      block
        .trim()
        .replace(/^\d+\n(?=\d{2}:\d{2}:\d{2},)/, "")
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2"),
    )
    .filter((block) => /-->/.test(block));
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
};

const assTime = (t: string) => {
  const [h = "0", m = "00", s = "00.00"] = t.split(":");
  return `${h.padStart(2, "0")}:${m}:${s.padEnd(6, "0")}`;
};

// ASS alignment (numpad layout: 7 8 9 top, 4 5 6 middle, 1 2 3 bottom) as
// WebVTT cue settings, which TVs honour; the page's overlay ignores them.
const alignment = (raw: string): string => {
  const an = /\\an([1-9])/.exec(raw)?.[1];
  if (!an) return "";
  const n = Number(an);
  const vertical = n >= 7 ? "line:10%" : n >= 4 ? "line:50%" : "";
  const horizontal = n % 3 === 1 ? "align:start" : n % 3 === 0 ? "align:end" : "";
  return [vertical, horizontal].filter(Boolean).join(" ");
};

const assToVtt = (text: string): string => {
  const events = text.split(/^\[Events\]\s*$/m)[1] ?? "";
  const format =
    /^Format:\s*(.+)$/m
      .exec(events)?.[1]
      ?.split(",")
      .map((s) => s.trim()) ?? [];
  const at = (cols: string[], name: string) => cols[format.indexOf(name)] ?? "";
  const cues = events
    .split("\n")
    .filter((l) => l.startsWith("Dialogue:"))
    .map((l) => {
      const cols = l.slice("Dialogue:".length).split(",");
      const rest = cols.slice(format.length - 1).join(",");
      const fixed = [...cols.slice(0, format.length - 1), rest];
      const raw = at(fixed, "Text").trim();
      const line = raw
        .replace(/\{[^}]*\}/g, "")
        .replace(/\\N/g, "\n")
        .replace(/\\h/g, " ");
      const settings = alignment(raw);
      return `${assTime(at(fixed, "Start"))} --> ${assTime(at(fixed, "End"))}${settings ? ` ${settings}` : ""}\n${line}`;
    });
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
};

export type Media = ReturnType<typeof media>;
