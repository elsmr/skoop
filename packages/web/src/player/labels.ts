import { language } from "@/model";
import type { Stream } from "@skoop/api";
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
export const audioLabel = (a: Stream): Label => ({
  name: language(a.lang) ?? a.title ?? "Audio",
  detail: uniq([codecName(a.codec), channels(a.channels)]).join(" "),
});
export const asText = (l: Label) => (l.detail ? `${l.name} (${l.detail})` : l.name);
