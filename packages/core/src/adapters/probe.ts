import * as v from "valibot";
import { type ByteSource, cuePoints } from "../plan/matroska";
import { normalizeLanguage } from "../plan/subtitles";
import { parse, type Check, isSdh, type Keyframes, type MediaInfo, type Probe, type Stream } from "@skoop/contract";
import { run as spawn } from "./process";
import { attempt, attemptAsync, err, fail, okAsync, type RA, traverse } from "@skoop/std/result";

const SCOPE = "ffprobe";

// Image-based tracks are not what a viewer without the language wants; only
// text tracks count as "subtitled" when deciding what to fetch. PGS is the
// one bitmap format the player draws.
export const TEXT_CODECS = new Set(["subrip", "srt", "ass", "ssa", "mov_text", "webvtt", "text"]);
const BITMAP_CODECS = new Set(["hdmv_pgs_subtitle"]);
export const PLAYABLE_CODECS = new Set([...TEXT_CODECS, ...BITMAP_CODECS]);

const num = v.pipe(v.string(), v.transform(Number), v.number());
const SideData = v.object({
  side_data_type: v.optional(v.string()),
  dv_profile: v.optional(v.number()),
  dv_bl_signal_compatibility_id: v.optional(v.number()),
});
type SideData = v.InferOutput<typeof SideData>;

// How a video stream is mastered. Dolby Vision shows as a configuration
// record in the side data; its base layer is what a player without DV sees.
export const masteringOf = (s: {
  color_transfer?: string;
  side_data_list?: SideData[];
}): Pick<Stream, "hdr" | "dv"> => {
  const dovi = s.side_data_list?.find((d) => /dovi|dolby vision/i.test(d.side_data_type ?? ""));
  if (dovi) {
    return {
      hdr: "dv",
      ...(dovi.dv_profile !== undefined && dovi.dv_bl_signal_compatibility_id !== undefined
        ? { dv: { profile: dovi.dv_profile, compat: dovi.dv_bl_signal_compatibility_id } }
        : {}),
    };
  }
  if (s.color_transfer === "smpte2084") return { hdr: "hdr10" };
  if (s.color_transfer === "arib-std-b67") return { hdr: "hlg" };
  return {};
};

const Output = v.object({
  format: v.optional(v.object({ duration: v.optional(num) })),
  streams: v.optional(
    v.array(
      v.object({
        index: v.number(),
        codec_type: v.string(),
        codec_name: v.optional(v.string()),
        profile: v.optional(v.string()),
        level: v.optional(v.number()),
        pix_fmt: v.optional(v.string()),
        width: v.optional(v.number()),
        height: v.optional(v.number()),
        color_transfer: v.optional(v.string()),
        side_data_list: v.optional(v.array(SideData)),
        channels: v.optional(v.number()),
        disposition: v.optional(
          v.object({
            default: v.optional(v.number()),
            forced: v.optional(v.number()),
            hearing_impaired: v.optional(v.number()),
            attached_pic: v.optional(v.number()),
          }),
        ),
        tags: v.optional(v.object({ language: v.optional(v.string()), title: v.optional(v.string()) })),
      }),
    ),
    [],
  ),
});

const isStreamType = (t: string): t is Stream["type"] => t === "video" || t === "audio" || t === "subtitle";

const run = (bin: string, path: string): RA<MediaInfo> =>
  spawn(SCOPE, [bin, "-v", "error", "-show_streams", "-show_format", "-of", "json", path])
    .andThen(({ out, stderr, code }) =>
      code === 0
        ? attempt(SCOPE, (): unknown => JSON.parse(new TextDecoder().decode(out))).andThen(parse(SCOPE, Output))
        : err(fail(SCOPE, stderr.trim() || `exit ${code}`)),
    )
    .map((o) => ({
      duration: o.format?.duration,
      // Cover art in an mp4 is a one-frame mjpeg "video" stream; nothing downstream wants it.
      streams: o.streams.flatMap((s): Stream[] =>
        isStreamType(s.codec_type) && s.codec_name && s.disposition?.attached_pic !== 1
          ? [
              {
                index: s.index,
                type: s.codec_type,
                codec: s.codec_name,
                profile: s.profile,
                level: s.level,
                pixFmt: s.pix_fmt,
                width: s.width,
                height: s.height,
                ...masteringOf(s),
                channels: s.channels,
                lang: s.tags?.language === undefined ? undefined : normalizeLanguage(s.tags.language),
                title: s.tags?.title,
                default: s.disposition?.default === 1,
                forced: s.disposition?.forced === 1,
                // Most muxers only say so in the title.
                ...(s.codec_type === "subtitle" && {
                  sdh: s.disposition?.hearing_impaired === 1 || /sdh|hearing/i.test(s.tags?.title ?? ""),
                }),
              },
            ]
          : [],
      ),
    }));

// The first packet's dts as the muxer saw it. ffmpeg 7 labels it dts_time,
// 6.1 (Ubuntu 24.04, Debian 12) pkt_dts_time.
export const muxerDts = (trace: string): number | undefined => {
  const dts = /muxer <- .*?\b(?:pkt_)?dts_time:(-?[\d.]+)/.exec(trace)?.[1];
  return dts === undefined ? undefined : Number(dts);
};

// How far below zero the remux puts the first frame's decode time: B-frames
// make the first dts negative by the reorder depth, and ffmpeg fills those
// leading values from the frame duration at a precision no ffprobe field
// reproduces. So it is measured, not derived: remux one frame with the flags
// the daemon uses and read the muxer's own dts from its trace. A millisecond
// of margin covers the three decimals it prints.
const reorderOffset = (ffmpeg: string, path: string): RA<number> =>
  attemptAsync(
    SCOPE,
    (async () => {
      const proc = Bun.spawn(
        [
          ffmpeg,
          "-v",
          "debug",
          "-nostdin",
          "-debug_ts",
          "-i",
          path,
          "-map",
          "0:v:0",
          "-an",
          "-sn",
          "-dn",
          "-c:v",
          "copy",
          "-copyts",
          "-avoid_negative_ts",
          "disabled",
          "-movflags",
          "frag_keyframe+empty_moov+default_base_moof",
          "-frames:v",
          "1",
          "-f",
          "mp4",
          "-",
        ],
        { stdin: "ignore", stdout: "ignore", stderr: "pipe" },
      );
      const [trace, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      return { trace, code };
    })(),
  ).andThen(({ trace, code }) => {
    const dts = muxerDts(trace);
    if (code !== 0 || dts === undefined) return err(fail(SCOPE, `ffmpeg trace has no muxer dts for ${path}`));
    return okAsync(Math.max(0, -dts + 0.001));
  });

// The keyframe the demuxer lands on seeking to `at`: its time, and whether
// the packet is flagged as one.
const keyframeAt = (bin: string, path: string, at: number): RA<{ pts: number; key: boolean } | undefined> =>
  attemptAsync(
    SCOPE,
    (async () => {
      const proc = Bun.spawn(
        [
          bin,
          "-v",
          "error",
          "-read_intervals",
          `${at}%+#1`,
          "-select_streams",
          "v:0",
          "-show_entries",
          "packet=pts_time,flags",
          "-of",
          "csv=p=0",
          path,
        ],
        { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
      );
      const out = await new Response(proc.stdout).text();
      await proc.exited;
      return out.trim().split(",");
    })(),
  ).map(([pts, flags]) => {
    const t = Number(pts);
    return Number.isFinite(t) ? { pts: t, key: flags?.startsWith("K") ?? false } : undefined;
  });

// The file's own index, trusted only after two of its entries (the last and
// the middle) prove to sit on keyframes: a muxer that wrote cues anywhere
// else would otherwise leave an index that breaks every segment after the
// first bad one. `cues` is where the index is read from when that is not
// the input itself: a file still downloading, its index read through the
// client and its packets over a URL. Such a file's middle may be the last
// of it to arrive, so it proves the second entry instead, near the head
// playback needs first anyway.
const fromCues = (
  bin: string,
  path: string,
  cues: string | ByteSource = path,
): RA<Pick<Keyframes, "times" | "positions">> =>
  cuePoints(cues, path).andThen((points) => {
    const times = points.map((p) => p.time);
    const other = typeof cues === "string" ? Math.floor(times.length / 2) : 1;
    const samples = [times[times.length - 1], times[other]].filter((t): t is number => t !== undefined && t > 0);
    return traverse(samples, (t) => keyframeAt(bin, path, t)).andThen((hits) =>
      hits.every((h, i) => h?.key && Math.abs(h.pts - (samples[i] ?? 0)) < 0.002)
        ? okAsync({ times, positions: points.map((p) => p.position) })
        : err(fail(SCOPE, `${path}: cues are not on keyframes`)),
    );
  });

// Every keyframe, by demuxing the whole file: a full sequential read, so it
// reports progress and, where the OS offers it, yields the disk to anything
// else that wants it.
const fromPackets = (
  bin: string,
  path: string,
  duration: number | undefined,
  onProgress: (ratio: number) => void,
  ionice = Bun.which("ionice") ?? undefined,
): RA<number[]> =>
  attemptAsync(
    SCOPE,
    (async () => {
      const proc = Bun.spawn(
        [
          ...(ionice ? [ionice, "-c", "3"] : []),
          bin,
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "packet=pts_time,flags",
          "-of",
          "csv=p=0",
          path,
        ],
        { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
      );
      const times: number[] = [];
      let tail = "";
      let last = -1;
      for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
        const lines = (tail + chunk).split("\n");
        tail = lines.pop() ?? "";
        for (const line of lines) {
          const [pts, flags] = line.split(",");
          const t = Number(pts);
          if (!Number.isFinite(t)) continue;
          if (flags?.startsWith("K")) times.push(t);
          if (duration && t - last >= duration / 100) {
            last = t;
            onProgress(Math.min(1, t / duration));
          }
        }
      }
      const [errText, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      return { times, errText, code };
    })(),
  ).andThen(({ times, errText, code }) => {
    if (code !== 0) return err(fail(SCOPE, errText.trim() || `exit ${code}`));
    return times.length ? okAsync(times.toSorted((a, b) => a - b)) : err(fail(SCOPE, `no keyframes in ${path}`));
  });

const keyframes = (
  bin: string,
  ffmpeg: string,
  path: string,
  duration: number | undefined,
  onProgress: (ratio: number) => void,
): RA<Pick<Keyframes, "offset" | "times">> =>
  fromCues(bin, path)
    .map((k) => k.times)
    .orElse(() => fromPackets(bin, path, duration, onProgress))
    .andThen((times) => reorderOffset(ffmpeg, path).map((offset) => ({ offset, times })));

// Absent ffprobe is not an error: the caller then judges sidecars only.
export const ffprobe = (
  bin = Bun.which("ffprobe") ?? undefined,
  ffmpeg = Bun.which("ffmpeg") ?? undefined,
): Probe & { available: boolean } => ({
  available: bin !== undefined,
  streams: (path) => (bin === undefined ? okAsync(undefined) : run(bin, path)),
  subtitleTracks: (path) =>
    bin === undefined
      ? okAsync(undefined)
      : run(bin, path).map((info) =>
          info.streams
            .filter((s) => s.type === "subtitle" && TEXT_CODECS.has(s.codec))
            .map((s) => ({ lang: s.lang ?? "und", sdh: isSdh(s) })),
        ),
  // The index needs both binaries: ffprobe for the keyframes, ffmpeg for the offset.
  keyframes: (path, duration, onProgress = () => {}) =>
    bin === undefined || ffmpeg === undefined ? okAsync(undefined) : keyframes(bin, ffmpeg, path, duration, onProgress),
  keyframesFromCues: (input, cues) =>
    bin === undefined || ffmpeg === undefined
      ? attemptAsync(SCOPE, cues.close()).map(() => undefined)
      : fromCues(bin, input, cues).andThen((k) => reorderOffset(ffmpeg, input).map((offset) => ({ offset, ...k }))),
});

export const ffprobeCheck = (): Check => {
  const bin = Bun.which("ffprobe");
  return bin
    ? { name: SCOPE, ok: true, detail: bin }
    : { name: SCOPE, ok: "warn", detail: "not found; embedded subtitles are invisible, only sidecar files count" };
};
