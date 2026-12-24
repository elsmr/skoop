import { langCode, language } from "@/shared/languages";
import { m as msg } from "@/paraglide/messages";
import type { Stream, MediaFile } from "@skoop/contract";
import { clock } from "@skoop/subtitles";

export { clock };

export const uniq = (xs: (string | undefined)[]) => xs.filter((x, i, a): x is string => !!x && a.indexOf(x) === i);

// What a menu row says: a name and a muted detail (format, codec, channels).
export type Label = { name: string; detail?: string };
export const channels = (n: number | undefined) =>
  n === 6 ? "5.1" : n === 8 ? "7.1" : n === 2 ? "stereo" : n === 1 ? "mono" : n ? `${n}ch` : undefined;
const CODEC: Record<string, string> = {
  eac3: "E-AC-3",
  ac3: "AC-3",
  truehd: "TrueHD",
  opus: "Opus",
  hevc: "HEVC",
  h264: "H.264",
  vp9: "VP9",
};
export const codecName = (codec: string) => CODEC[codec] ?? codec.toUpperCase();
// Neither ffprobe nor the daemon says so; the title does, in most languages with this stem.
export const isCommentary = (t: { title?: string }) => /comment/i.test(t.title ?? "");
// The best-ranked track in the viewer's languages, else the file's default.
export const defaultAudio = (file: MediaFile, audioLanguages: string[]) =>
  audioLanguages
    .map((l) => file.audio.findIndex((a) => langCode(a.lang) === l && !isCommentary(a)))
    .find((i) => i >= 0) ??
  Math.max(
    0,
    file.audio.findIndex((a) => a.default),
  );

export const audioLabel = (a: Stream): Label => ({
  name: uniq([language(a.lang) ?? a.title ?? msg.audio(), isCommentary(a) ? msg.commentary() : undefined]).join(" · "),
  detail: uniq([codecName(a.codec), channels(a.channels)]).join(" "),
});
export const asText = (l: Label) => (l.detail ? `${l.name} (${l.detail})` : l.name);
