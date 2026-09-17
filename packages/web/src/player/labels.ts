import { language } from "@/model";
import type { Stream } from "@skoop/api";
import { clock } from "@skoop/subtitles";

export { clock };

export const uniq = (xs: (string | undefined)[]) => xs.filter((x, i, a): x is string => !!x && a.indexOf(x) === i);

// What a menu row says: a name and a muted detail (format, codec, channels).
export type Label = { name: string; detail?: string };
const channels = (n: number | undefined) =>
  n === 6 ? "5.1" : n === 8 ? "7.1" : n === 2 ? "stereo" : n === 1 ? "mono" : n ? `${n}ch` : undefined;
export const audioLabel = (a: Stream): Label => ({
  name: language(a.lang) ?? a.title ?? "Audio",
  detail: uniq([a.codec.toUpperCase().replace("EAC3", "E-AC-3").replace(/^AC3$/, "AC-3"), channels(a.channels)]).join(
    " ",
  ),
});
export const asText = (l: Label) => (l.detail ? `${l.name} (${l.detail})` : l.name);
