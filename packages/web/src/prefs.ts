import { attempt, parseJson } from "@skoop/std/result";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { toast } from "@skoop/ui";
import { percent } from "@/shared/format";
import { browserLanguages } from "@/shared/languages";
import { m as msg } from "@/paraglide/messages";
import {
  applySubtitles,
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  presetStyle,
  sameStyle,
  type SubtitleStyle,
  subtitleStyle,
} from "@skoop/subtitles";
import type { UserPrefs } from "@skoop/contract";
import { useLive } from "@/api/status";
import { me } from "@/api/users";

export { DEFAULT_SUBTITLES, DEFAULT_SUBTITLES_HDR, presetStyle, sameStyle, type SubtitleStyle, subtitleStyle };

// The choices the Preferences form and the player's style menu both offer.
export type Option<V> = { value: V; label: string };
export const SUBTITLE_OPTIONS = {
  preset: [
    { value: "default", label: msg.preset_default() },
    { value: "large", label: msg.preset_large() },
    { value: "outline", label: msg.outline() },
    { value: "boxed", label: msg.preset_boxed() },
    { value: "classic", label: msg.preset_classic() },
  ] satisfies Option<string>[],
  size: [
    { value: 0.8, label: "S" },
    { value: 1, label: "M" },
    { value: 1.25, label: "L" },
    { value: 1.5, label: "XL" },
  ] satisfies Option<number>[],
  color: [
    { value: "#ffffff", label: msg.white() }, // token-exempt: user's subtitle colour
    { value: "#e6e6e6", label: msg.soft_white() }, // token-exempt: user's subtitle colour
    { value: "#cfcfcf", label: msg.grey() }, // token-exempt: user's subtitle colour
    { value: "#f3e5c3", label: msg.warm() }, // token-exempt: user's subtitle colour
    { value: "#ffe45c", label: msg.yellow() }, // token-exempt: user's subtitle colour
  ] satisfies Option<string>[],
  edge: [
    { value: "shadow", label: msg.shadow() }, // token-exempt: an edge style, not a class
    { value: "outline", label: msg.outline() },
    { value: "none", label: msg.none() },
  ] satisfies Option<SubtitleStyle["edge"]>[],
  background: [
    { value: "none", label: msg.none() },
    { value: "dim", label: msg.dim() },
    { value: "solid", label: msg.solid() },
  ] satisfies Option<SubtitleStyle["background"]>[],
  opacity: [1, 0.9, 0.85, 0.75, 0.6, 0.5].map((v) => ({ value: v, label: percent(v) })),
};
// The preset a style equals, if any.
export const presetOf = (s: SubtitleStyle, hdr: boolean) =>
  SUBTITLE_OPTIONS.preset.find((p) => sameStyle(s, presetStyle(p.value, hdr)))?.value;

// Choices about this screen: what looks right on a phone, a laptop and a TV
// differs, so they stay in the browser. Anything that is about the person
// (languages, SDH) is UserPrefs, on the daemon.
export type Theme = "system" | "light" | "dark";
// `player`: "builtin" (default), a configured media server, or "custom" —
// then `customPlayer` is a URL template opened with the file URL in `{url}`
// (e.g. vlc://{url}, or an mpv handler).
export type Prefs = {
  theme: Theme;
  player?: string;
  customPlayer?: string;
  // Leaving the player keeps it going in a corner (default); off, leaving stops it, TV included.
  miniPlayer?: boolean;
  // Switching tabs pops the player out into a floating window (default off).
  autoPip?: boolean;
  subtitles?: Partial<SubtitleStyle>;
  subtitlesHdr?: Partial<SubtitleStyle>;
  // Home opens on one spotlighted title; off, it starts at the rows.
  spotlight: boolean;
  // Filtered views pinned to Home as rows, in the order they were saved.
  shelves: SavedShelf[];
};
export type SavedShelf = { name: string; path: string };

const KEY = "skoop.prefs";
const DEFAULT: Prefs = { theme: "dark", spotlight: true, shelves: [] };

// A shelf's path is navigated to, so only an in-app path survives the read.
const savedShelves = (raw: unknown): SavedShelf[] =>
  Array.isArray(raw)
    ? raw.flatMap((x: unknown) => {
        if (typeof x !== "object" || x === null) return [];
        const r: Record<string, unknown> = { ...x };
        return typeof r.name === "string" && typeof r.path === "string" && /^\/(?![/\\])/.test(r.path)
          ? [{ name: r.name, path: r.path }]
          : [];
      })
    : [];

const read = (): Prefs =>
  attempt("prefs", () => localStorage.getItem(KEY) ?? "{}")
    .andThen((text) => parseJson(text))
    .map((raw): Prefs => {
      if (typeof raw !== "object" || raw === null) return DEFAULT;
      const r: Record<string, unknown> = { ...raw };
      return {
        theme: r.theme === "light" || r.theme === "system" ? r.theme : "dark",
        player: typeof r.player === "string" ? r.player : undefined,
        customPlayer: typeof r.customPlayer === "string" ? r.customPlayer : undefined,
        miniPlayer: typeof r.miniPlayer === "boolean" ? r.miniPlayer : undefined,
        autoPip: typeof r.autoPip === "boolean" ? r.autoPip : undefined,
        subtitles: typeof r.subtitles === "object" && r.subtitles !== null ? subtitleStyle(r.subtitles) : undefined,
        subtitlesHdr:
          typeof r.subtitlesHdr === "object" && r.subtitlesHdr !== null ? subtitleStyle(r.subtitlesHdr) : undefined,
        spotlight: typeof r.spotlight === "boolean" ? r.spotlight : true,
        shelves: savedShelves(r.shelves),
      };
    })
    .unwrapOr(DEFAULT);

const codes = (raw: unknown) =>
  Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && /^[a-z]{2}$/.test(x)) : undefined;

// Audio languages used to be a browser choice; the first sign-in that finds
// them here moves them to the account.
const legacyAudio = (): string[] | undefined =>
  attempt("prefs", () => localStorage.getItem(KEY) ?? "{}")
    .andThen((text) => parseJson(text))
    .map((raw) => {
      if (typeof raw !== "object" || raw === null) return undefined;
      const r: Record<string, unknown> = { ...raw };
      return codes(r.audioLanguages);
    })
    .unwrapOr(undefined);

const dark = () => window.matchMedia("(prefers-color-scheme: dark)");

// index.html runs the same rule inline before paint, so the first frame is
// right. The browser chrome's colour (theme-color) is --background of the
// active theme, index.css.
export const applyTheme = (t: Theme) => {
  const isDark = t === "dark" || (t === "system" && dark().matches);
  document.documentElement.classList.toggle("dark", isDark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? "#110c0b" : "#f9f6f2"); // token-exempt: theme-color takes a literal, each theme's --background
};

// This browser's choices, kept in localStorage.
export const usePrefs = create<Prefs>(read);
export const setPrefs = (patch: Partial<Prefs>) => {
  const next = { ...usePrefs.getState(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  usePrefs.setState(next, true);
};
export const resolvedTheme = (t: Theme): "light" | "dark" => (t === "system" ? (dark().matches ? "dark" : "light") : t);

// The page follows the stored theme and subtitle styles; mounted once, by App.
export const usePrefsEffects = () => {
  const { theme, subtitles, subtitlesHdr } = usePrefs(
    useShallow((p) => ({ theme: p.theme, subtitles: p.subtitles, subtitlesHdr: p.subtitlesHdr })),
  );
  useEffect(() => applySubtitles({ ...DEFAULT_SUBTITLES, ...subtitles }), [subtitles]);
  useEffect(() => applySubtitles({ ...DEFAULT_SUBTITLES_HDR, ...subtitlesHdr }, "subtitle-hdr"), [subtitlesHdr]);
  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system") return;
    const mq = dark();
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);
};

// The signed-in user's choices, kept on the daemon so they follow the person
// between browsers.
export const useMe = create<{ me?: UserPrefs }>(() => ({}));
export const setMe = async (patch: Partial<UserPrefs>) => {
  useMe.setState((s) => ({ me: { ...s.me, ...patch } }));
  await me.setPrefs(patch).match(
    (saved) => useMe.setState({ me: saved }),
    (f) => toast.error(f.message),
  );
};
// A user who never picked subtitle languages gets the browser's, saved so
// what the daemon fetches is what the player would pick.
export const loadMe = () =>
  void me.prefs().match(
    (mine) => {
      useMe.setState({ me: mine });
      const audio = mine.audio === undefined ? legacyAudio() : undefined;
      const patch = {
        ...(mine.languages === undefined ? { languages: browserLanguages() } : {}),
        ...(audio ? { audio } : {}),
      };
      if (Object.keys(patch).length) void setMe(patch);
    },
    (f) => toast.error(f.message),
  );

// The languages the track pickers start on, in order: the account's, else the
// browser's, else (for subtitles) what the daemon fetches.
export const useLanguages = () => {
  const mine = useMe((s) => s.me?.languages);
  const server = useLive((l) => l.snapshot?.languages);
  return useMemo(() => {
    const langs = mine ?? browserLanguages();
    return [...new Set(langs.length ? langs : (server ?? []))];
  }, [mine, server]);
};
export const useAudioLanguages = () => {
  const mine = useMe((s) => s.me?.audio);
  return useMemo(() => mine ?? browserLanguages(), [mine]);
};
