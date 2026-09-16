import { useEffect, useState } from "react";

// Local choices about how this browser shows things. Nothing here changes
// what the daemon does; that lives in config.toml.
export type Theme = "system" | "light" | "dark";
// `player`: "builtin" (default), a configured media server, or "custom" —
// then `customPlayer` is a URL template opened with the file URL in `{url}`
// (e.g. vlc://{url}, or an mpv handler).
// `languages` / `audioLanguages`: subtitle and audio languages to prefer,
// in order (ISO 639-1); unset = the browser's languages.
export type SubtitleStyle = {
  size: number; // multiplier on the player's base size
  color: string;
  opacity: number; // 0.5–1; below 1 tames glare on HDR screens
  edge: "shadow" | "outline" | "none";
  background: "none" | "dim" | "solid";
};
export const DEFAULT_SUBTITLES: SubtitleStyle = {
  size: 1,
  color: "#e6e6e6",
  opacity: 1,
  edge: "shadow",
  background: "none",
};
// Used when an HDR picture plays on an HDR screen: SDR white sits well
// above the picture's average level there and glares.
export const DEFAULT_SUBTITLES_HDR: SubtitleStyle = {
  size: 1,
  color: "#cfcfcf",
  opacity: 0.85,
  edge: "shadow",
  background: "none",
};
export const SUBTITLE_PRESETS: Record<string, SubtitleStyle> = {
  default: DEFAULT_SUBTITLES,
  netflix: { size: 1.1, color: "#ffffff", opacity: 1, edge: "shadow", background: "none" },
  outline: { size: 1, color: "#ffffff", opacity: 1, edge: "outline", background: "none" },
  boxed: { size: 1, color: "#ffffff", opacity: 1, edge: "none", background: "dim" },
  hdr: DEFAULT_SUBTITLES_HDR,
};
// The choices the Preferences form and the player's style menu both offer.
export type Option<V> = { value: V; label: string };
export const SUBTITLE_OPTIONS = {
  preset: [
    { value: "default", label: "Default" },
    { value: "netflix", label: "Netflix" },
    { value: "outline", label: "Outline" },
    { value: "boxed", label: "Boxed" },
    { value: "hdr", label: "HDR" },
  ] satisfies Option<string>[],
  size: [
    { value: 0.8, label: "S" },
    { value: 1, label: "M" },
    { value: 1.25, label: "L" },
    { value: 1.5, label: "XL" },
  ] satisfies Option<number>[],
  color: [
    { value: "#ffffff", label: "White" },
    { value: "#e6e6e6", label: "Soft white" },
    { value: "#cfcfcf", label: "Grey" },
    { value: "#f3e5c3", label: "Warm" },
    { value: "#ffe45c", label: "Yellow" },
  ] satisfies Option<string>[],
  edge: [
    { value: "shadow", label: "Shadow" },
    { value: "outline", label: "Outline" },
    { value: "none", label: "None" },
  ] satisfies Option<SubtitleStyle["edge"]>[],
  background: [
    { value: "none", label: "None" },
    { value: "dim", label: "Dim" },
    { value: "solid", label: "Solid" },
  ] satisfies Option<SubtitleStyle["background"]>[],
  opacity: [1, 0.9, 0.85, 0.75, 0.6, 0.5].map((v) => ({ value: v, label: `${Math.round(v * 100)}%` })),
};
export const sameStyle = (a: SubtitleStyle, b: SubtitleStyle) =>
  a.size === b.size &&
  a.color === b.color &&
  a.opacity === b.opacity &&
  a.edge === b.edge &&
  a.background === b.background;
// The preset a style equals, if any.
export const presetOf = (s: SubtitleStyle) =>
  SUBTITLE_OPTIONS.preset.find((p) => sameStyle(s, SUBTITLE_PRESETS[p.value] ?? DEFAULT_SUBTITLES))?.value;

export type Prefs = {
  theme: Theme;
  player?: string;
  customPlayer?: string;
  languages?: string[];
  audioLanguages?: string[];
  subtitles?: Partial<SubtitleStyle>;
  subtitlesHdr?: Partial<SubtitleStyle>;
};

const KEY = "skoop.prefs";
const DEFAULT: Prefs = { theme: "system" };

const read = (): Prefs => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (typeof raw !== "object" || raw === null) return DEFAULT;
    const r: Record<string, unknown> = { ...raw };
    return {
      theme: r.theme === "light" || r.theme === "dark" ? r.theme : "system",
      player: typeof r.player === "string" ? r.player : undefined,
      customPlayer: typeof r.customPlayer === "string" ? r.customPlayer : undefined,
      languages: codes(r.languages),
      audioLanguages: codes(r.audioLanguages),
      subtitles: typeof r.subtitles === "object" && r.subtitles !== null ? subtitleStyle(r.subtitles) : undefined,
      subtitlesHdr:
        typeof r.subtitlesHdr === "object" && r.subtitlesHdr !== null ? subtitleStyle(r.subtitlesHdr) : undefined,
    };
  } catch {
    return DEFAULT;
  }
};

const codes = (raw: unknown) =>
  Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && /^[a-z]{2}$/.test(x)) : undefined;

// Only known keys with plausible values survive a round trip through storage.
const subtitleStyle = (raw: object): Partial<SubtitleStyle> => {
  const r: Record<string, unknown> = { ...raw };
  const edge = r.edge === "shadow" || r.edge === "outline" || r.edge === "none" ? r.edge : undefined;
  const background =
    r.background === "none" || r.background === "dim" || r.background === "solid" ? r.background : undefined;
  return {
    ...(typeof r.size === "number" && r.size > 0 ? { size: r.size } : {}),
    ...(typeof r.color === "string" && /^#[0-9a-f]{6}$/i.test(r.color) ? { color: r.color } : {}),
    ...(typeof r.opacity === "number" && r.opacity >= 0.5 && r.opacity <= 1 ? { opacity: r.opacity } : {}),
    ...(edge ? { edge } : {}),
    ...(background ? { background } : {}),
  };
};

const dark = () => window.matchMedia("(prefers-color-scheme: dark)");

const SHADOW = "0 0 0.16em rgb(0 0 0 / 0.9), 0 0.04em 0.1em rgb(0 0 0 / 0.85), 0 0 0.4em rgb(0 0 0 / 0.6)";
// The player reads these; see .subtitles in index.css. The HDR set lives
// under --subtitle-hdr-* and takes over inside .subtitles[data-hdr].
export const applySubtitles = (s: SubtitleStyle, prefix = "subtitle") => {
  const set = (k: string, v: string) => document.documentElement.style.setProperty(`--${prefix}-${k}`, v);
  set("scale", String(s.size));
  set("color", s.color);
  set("opacity", String(s.opacity));
  set("bg", s.background === "solid" ? "#000" : s.background === "dim" ? "rgb(0 0 0 / 0.6)" : "transparent");
  set("shadow", s.edge === "shadow" ? SHADOW : "none");
  set("stroke", s.edge === "outline" ? "0.07em #000" : s.edge === "shadow" ? "0.03em rgb(0 0 0 / 0.7)" : "0");
};
// index.html runs the same rule inline before paint, so the first frame is right.
export const applyTheme = (t: Theme) =>
  document.documentElement.classList.toggle("dark", t === "dark" || (t === "system" && dark().matches));

export const usePrefs = () => {
  const [prefs, setState] = useState<Prefs>(read);
  const set = (patch: Partial<Prefs>) => {
    const next = { ...prefs, ...patch };
    localStorage.setItem(KEY, JSON.stringify(next));
    setState(next);
  };
  useEffect(() => applySubtitles({ ...DEFAULT_SUBTITLES, ...prefs.subtitles }), [prefs.subtitles]);
  useEffect(
    () => applySubtitles({ ...DEFAULT_SUBTITLES_HDR, ...prefs.subtitlesHdr }, "subtitle-hdr"),
    [prefs.subtitlesHdr],
  );
  useEffect(() => {
    applyTheme(prefs.theme);
    if (prefs.theme !== "system") return;
    const mq = dark();
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [prefs.theme]);
  const resolved: "light" | "dark" = prefs.theme === "system" ? (dark().matches ? "dark" : "light") : prefs.theme;
  return { prefs, set, resolved };
};
