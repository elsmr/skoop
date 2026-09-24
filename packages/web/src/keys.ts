import { useEffect, useEffectEvent } from "react";
import { m as msg } from "@/paraglide/messages";

// Every shortcut is declared here once; the help dialog, button hints and
// the key handler all read this table. `keys` are chord strings: modifier
// names joined with "+", then the key as the browser reports it.
export type ShortcutId =
  | "search"
  | "filter"
  | "add"
  | "activity"
  | "settings"
  | "help"
  | "tab.all"
  | "tab.movie"
  | "tab.series"
  | "toggle.active"
  | "toggle.following";

export type Shortcut = { id: ShortcutId; keys: string[]; label: () => string; group: "find" | "go" | "act" };

export const SHORTCUTS: Shortcut[] = [
  { id: "search", keys: ["Meta+k", "Control+k"], label: msg.search_your_library, group: "find" },
  { id: "filter", keys: ["Meta+f", "Control+f", "/"], label: msg.filter_by_title, group: "find" },
  { id: "add", keys: ["a"], label: msg.add_a_movie_or_series, group: "find" },
  { id: "activity", keys: ["d"], label: msg.activity, group: "go" },
  { id: "settings", keys: [","], label: msg.settings, group: "go" },
  { id: "tab.all", keys: ["1"], label: msg.home, group: "go" },
  { id: "tab.movie", keys: ["2"], label: msg.movies, group: "go" },
  { id: "tab.series", keys: ["3"], label: msg.series, group: "go" },
  { id: "toggle.active", keys: ["4"], label: msg.filter_downloading_toggle, group: "go" },
  { id: "toggle.following", keys: ["5"], label: msg.filter_auto_downloading_toggle, group: "go" },
  { id: "help", keys: ["?"], label: msg.keyboard_shortcuts, group: "act" },
];

export const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// "Meta+k" → "⌘K" on a Mac, "Ctrl K" elsewhere; symbols stay themselves.
export const keyLabel = (chord: string) =>
  chord
    .split("+")
    .map((k) =>
      k === "Meta"
        ? MAC
          ? "⌘"
          : "Win"
        : k === "Control"
          ? MAC
            ? "⌃"
            : "Ctrl"
          : k === "Shift"
            ? "⇧"
            : k === "Alt"
              ? MAC
                ? "⌥"
                : "Alt"
              : k.length === 1
                ? k.toUpperCase()
                : k,
    )
    .join(MAC ? "" : " ");

// Chords native to this platform: Meta on a Mac, Control elsewhere.
export const native = (keys: string[]) =>
  keys.filter((k) => (MAC ? !k.startsWith("Control+") : !k.startsWith("Meta+")));

// The first native chord, for hints.
export const hint = (id: ShortcutId) => {
  const s = SHORTCUTS.find((x) => x.id === id);
  const chord = s ? (native(s.keys)[0] ?? s.keys[0]) : undefined;
  return chord ? keyLabel(chord) : "";
};

const chordOf = (e: KeyboardEvent) => {
  const mods = [e.metaKey && "Meta", e.ctrlKey && "Control", e.altKey && "Alt"].filter(Boolean);
  // Shift is part of the chord for letters, already baked into symbols ("?", "/").
  const key = e.key.length === 1 && /[a-z]/i.test(e.key) ? e.key.toLowerCase() : e.key;
  if (e.shiftKey && /^[a-z]$/.test(key)) mods.push("Shift");
  return [...mods, key].join("+");
};

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

const dialogOpen = () => document.querySelector('[role="dialog"][data-state="open"]') !== null;

// Single-key shortcuts stay quiet while typing or while a dialog/sheet is
// open (Radix owns Escape, Tab and arrows there); modifier chords always fire.
export const useShortcuts = (handlers: Partial<Record<ShortcutId, () => void>>) => {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat) return;
    const chord = chordOf(e);
    const hit = SHORTCUTS.find((s) => s.keys.includes(chord));
    if (!hit) return;
    const modified = e.metaKey || e.ctrlKey;
    if (!modified && (typing(e.target) || dialogOpen())) return;
    const run = handlers[hit.id];
    if (!run) return;
    e.preventDefault();
    run();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
};

// Roving focus for a CSS grid of focusable cards: arrows move by one card
// or one row (columns measured from layout, so any breakpoint works),
// Home/End jump. Attach to the grid's onKeyDown.
export const gridKeyNav = (e: React.KeyboardEvent<HTMLElement>) => {
  const grid = e.currentTarget;
  const cards = [...grid.querySelectorAll<HTMLElement>("[data-card]")];
  const i = cards.findIndex((c) => c === document.activeElement);
  if (i < 0 || cards.length === 0) return;
  const top = cards[0]?.getBoundingClientRect().top;
  const cols = Math.max(1, cards.filter((c) => Math.abs(c.getBoundingClientRect().top - (top ?? 0)) < 1).length);
  const next: Record<string, number> = {
    ArrowRight: i + 1,
    ArrowLeft: i - 1,
    ArrowDown: i + cols,
    ArrowUp: i - cols,
    Home: 0,
    End: cards.length - 1,
  };
  const j = next[e.key];
  if (j === undefined) return;
  e.preventDefault();
  cards[Math.min(cards.length - 1, Math.max(0, j))]?.focus();
};
