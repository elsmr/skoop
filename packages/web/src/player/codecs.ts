import { m as msg } from "@/paraglide/messages";
import { native } from "@/player/hls";
import { idrOnly } from "@/player/openGop";
import type { Stream, MediaFile } from "@skoop/contract";

const tester = typeof document === "undefined" ? undefined : document.createElement("video");
export const can = (mime: string | undefined) =>
  mime !== undefined && tester !== undefined && tester.canPlayType(mime) !== "";
export const mse = (mime: string | undefined) =>
  mime !== undefined && typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(mime);

// RFC 6381 codec strings, from what ffprobe reported. Browsers are strict on
// the profile and lenient on the level.
const AVC_PROFILE: Record<string, string> = {
  Baseline: "42",
  "Constrained Baseline": "42",
  Main: "4D",
  Extended: "58",
  High: "64",
  "High 10": "6E",
  "High 4:2:2": "7A",
  "High 4:4:4 Predictive": "F4",
};
const HEVC_PROFILE: Record<string, string> = {
  Main: "1.6",
  "Main 10": "2.4",
  "Main Still Picture": "3.2",
  Rext: "4.10",
};
const tenBit = (s: Stream) => /10/.test(s.pixFmt ?? "");
export const videoCodec = (s: Stream): string | undefined => {
  switch (s.codec) {
    case "h264":
      return `avc1.${AVC_PROFILE[s.profile ?? ""] ?? "64"}00${Math.max(s.level ?? 40, 10)
        .toString(16)
        .padStart(2, "0")}`;
    case "hevc":
      return `hvc1.${HEVC_PROFILE[s.profile ?? ""] ?? "1.6"}.L${s.level && s.level > 0 ? s.level : 120}.B0`;
    case "av1":
      return `av01.${s.profile === "High" ? 1 : 0}.${String(s.level && s.level >= 0 ? s.level : 8).padStart(2, "0")}M.${tenBit(s) ? "10" : "08"}`;
    case "vp9":
      return `vp09.00.50.${tenBit(s) ? "10" : "08"}`;
    case "vp8":
      return "vp8";
    default:
      return undefined;
  }
};
export const AUDIO_CODEC: Record<string, string> = {
  aac: "mp4a.40.2",
  eac3: "ec-3",
  ac3: "ac-3",
  opus: "opus",
  flac: "flac",
  mp3: "mp4a.6b",
  alac: "alac",
};
export const mime = (video: string, audio: string | undefined) =>
  `video/mp4; codecs="${audio ? `${video}, ${audio}` : video}"`;

// Matroska is never handed over directly: Firefox answers "probably" for it
// and then renders nothing.
const MP4 = new Set(["mp4", "m4v", "mov"]);

// Direct play hands the file to <video> as is: native seeking, no ffmpeg. It
// needs a container the browser demuxes, the first audio track, and codecs it
// decodes. Otherwise the daemon serves it as HLS, remuxed segment by segment
// from the file's keyframe index, re-encoding the audio only when the browser
// cannot decode it.
// `indexing`: the file needs the remux but has no keyframe index yet, or is
// still downloading and has not got its first seconds; the player asks the
// daemon for the index and waits.
export type Source =
  | { mode: "direct" }
  | { mode: "hls"; aac: boolean }
  | { mode: "indexing" }
  | { mode: "unplayable"; reason: string };

export const plan = (file: MediaFile, audioIdx: number): Source => {
  if (file.downloading?.ready === false) return { mode: "indexing" };
  if (!file.probed) return { mode: "direct" };
  if (!file.video) return { mode: "unplayable", reason: msg.no_video_track() };
  const vc = videoCodec(file.video);
  if (!vc || !can(mime(vc, undefined)))
    return {
      mode: "unplayable",
      reason:
        file.video.codec === "hevc"
          ? msg.cannot_decode_hevc()
          : msg.cannot_decode({ codec: file.video.codec.toUpperCase() }),
    };
  const audio = file.audio[audioIdx];
  const ac = audio ? AUDIO_CODEC[audio.codec] : undefined;
  const audioOk = audio === undefined || can(mime(vc, ac));
  // Those Firefoxes seek in an open-GOP file by decoding from its first frame. The remux needs an index, which may never come.
  const slow = file.video.codec === "hevc" && file.indexed && idrOnly();
  if (MP4.has(file.container) && audioOk && audioIdx === 0 && !slow) return { mode: "direct" };
  return remux(file, vc, audio);
};

// The HLS plan for a file the browser will not play as is. Audio the browser
// cannot decode — or that has no MP4 codec string at all (DTS, TrueHD) — is
// encoded to AAC.
export const remux = (file: MediaFile, vc: string, audio: Stream | undefined): Source => {
  if (!file.indexed) return { mode: "indexing" };
  const ac = audio ? AUDIO_CODEC[audio.codec] : undefined;
  const aac = audio !== undefined && (ac === undefined || !mse(mime(vc, ac)));
  const type = mime(vc, audio ? (aac ? AUDIO_CODEC.aac : ac) : undefined);
  return native() || mse(type)
    ? { mode: "hls", aac }
    : { mode: "unplayable", reason: msg.cannot_stream({ codecs: type.replace(/^video\/mp4; codecs=/, "") }) };
};
