import { language } from "@/model";
import type { Stream } from "@skoop/api";

export const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const min = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return `${h ? `${h}:` : ""}${String(min).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};
// "1:23:45", "23:45" or "90" back to seconds; undefined when it is not a time.
export const unclock = (s: string) => {
  const parts = s.trim().split(":");
  if (parts.length > 3 || !parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return undefined;
  return parts.reduce((acc, n) => acc * 60 + Number(n), 0);
};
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
