import { useEffect, useEffectEvent } from "react";
import { m as msg } from "@/paraglide/messages";
import { desktop } from "@/player/native";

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
  | "toggle.following"
  | "player.focus"
  | "player.play"
  | "player.skip"
  | "player.tenth"
  | "player.frame"
  | "player.intro"
  | "player.next"
  | "player.episodes"
  | "player.subtitles"
  | "player.subtitlesOnOff"
  | "player.subtitleSize"
  | "player.audio"
  | "player.volume"
  | "player.mute"
  | "player.left"
  | "player.playOn"
  | "player.pip"
  | "player.mini"
  | "player.full"
  | "player.close"
  | "player.help"
  | "card.menu"
  | "card.play"
  | "card.restart"
  | "card.watched"
  | "card.remove";

export type Shortcut = {
  id: ShortcutId;
  keys: string[];
  label: () => string;
  group: "find" | "go" | "act" | "card" | "player";
};

// A chord standing for all ten digits.
const DIGITS = "0–9";

export const SHORTCUTS: Shortcut[] = [
  { id: "search", keys: ["Meta+k", "Control+k", "/"], label: msg.search_shortcut, group: "find" },
  { id: "filter", keys: ["Meta+f", "Control+f"], label: msg.shelf_filter, group: "find" },
  { id: "add", keys: ["a"], label: msg.add_a_movie_or_series, group: "find" },
  { id: "activity", keys: ["d"], label: msg.activity, group: "go" },
  { id: "settings", keys: [","], label: msg.settings, group: "go" },
  { id: "tab.all", keys: ["1"], label: msg.home, group: "go" },
  { id: "tab.movie", keys: ["2"], label: msg.movies, group: "go" },
  { id: "tab.series", keys: ["3"], label: msg.series, group: "go" },
  { id: "toggle.active", keys: ["4"], label: msg.filter_downloading_toggle, group: "go" },
  { id: "toggle.following", keys: ["5"], label: msg.filter_auto_downloading_toggle, group: "go" },
  { id: "help", keys: ["?"], label: msg.keyboard_shortcuts, group: "act" },
  // The focused card's own: it handles them (TitleCard), and only those its menu offers.
  { id: "card.menu", keys: [".", "Shift+F10"], label: msg.more_actions, group: "card" },
  { id: "card.play", keys: ["p"], label: msg.play, group: "card" },
  { id: "card.restart", keys: ["Shift+p"], label: msg.from_the_beginning, group: "card" },
  { id: "card.watched", keys: ["w"], label: msg.mark_watched_or_not, group: "card" },
  { id: "card.remove", keys: ["Backspace", "Delete"], label: msg.remove_from_library, group: "card" },
  // The player's own: it handles them (Player onKey), through playerShortcut.
  { id: "player.focus", keys: ["Tab", "Escape"], label: msg.player_key_focus, group: "player" },
  { id: "player.play", keys: [" ", "k"], label: msg.player_key_play, group: "player" },
  { id: "player.skip", keys: ["ArrowLeft", "ArrowRight", "j", "l"], label: msg.player_key_skip, group: "player" },
  { id: "player.tenth", keys: [DIGITS], label: msg.player_key_tenth, group: "player" },
  { id: "player.frame", keys: [",", "."], label: msg.player_key_frame, group: "player" },
  { id: "player.intro", keys: ["s"], label: msg.skip_intro, group: "player" },
  { id: "player.next", keys: ["n"], label: msg.next_episode, group: "player" },
  { id: "player.episodes", keys: ["e"], label: msg.title_episodes, group: "player" },
  { id: "player.subtitles", keys: ["c"], label: msg.subtitles, group: "player" },
  { id: "player.subtitlesOnOff", keys: ["Shift+c"], label: msg.player_key_subtitles_on_off, group: "player" },
  { id: "player.subtitleSize", keys: ["-", "+"], label: msg.player_key_subtitle_size, group: "player" },
  { id: "player.audio", keys: ["a"], label: msg.audio, group: "player" },
  { id: "player.volume", keys: ["ArrowUp", "ArrowDown"], label: msg.volume, group: "player" },
  { id: "player.mute", keys: ["m"], label: msg.mute, group: "player" },
  { id: "player.left", keys: ["r"], label: msg.player_key_time_left, group: "player" },
  { id: "player.playOn", keys: ["t"], label: msg.play_on_menu, group: "player" },
  { id: "player.pip", keys: ["p"], label: msg.picture_in_picture, group: "player" },
  { id: "player.mini", keys: ["i"], label: msg.player_key_corner, group: "player" },
  { id: "player.full", keys: ["f"], label: msg.full_screen, group: "player" },
  { id: "player.close", keys: ["Escape"], label: msg.close, group: "player" },
  { id: "player.help", keys: ["?"], label: msg.keyboard_shortcuts, group: "player" },
];

// What the lists show: mpv draws neither in a corner nor in a window of its
// own, so the desktop shell's player has no keys for them.
const NOT_IN_SHELL: readonly ShortcutId[] = ["player.pip", "player.mini"];
export const listed = (group: Shortcut["group"]) =>
  SHORTCUTS.filter((s) => s.group === group && !(desktop() && NOT_IN_SHELL.includes(s.id)));

export const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const NAMES: Record<string, string> = {
  Meta: MAC ? "⌘" : "Win",
  Control: MAC ? "⌃" : "Ctrl",
  Alt: MAC ? "⌥" : "Alt",
  Shift: "⇧",
  Backspace: MAC ? "⌫" : "Backspace",
  Escape: "Esc",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  " ": msg.key_space(),
  "-": "−",
};
// The keys of a chord as this platform names them: "Meta+k" → ⌘ K on a Mac,
// Ctrl K elsewhere; symbols stay themselves, "+" included.
export const keyLabels = (chord: string) =>
  chord.split(/(?<=[^+])\+/).map((k) => NAMES[k] ?? (k.length === 1 ? k.toUpperCase() : k));

// Chords native to this platform: Meta on a Mac, Control elsewhere.
export const native = (keys: string[]) =>
  keys.filter((k) => (MAC ? !k.startsWith("Control+") : !k.startsWith("Meta+")));

export const keysOf = (id: ShortcutId) => SHORTCUTS.find((s) => s.id === id)?.keys ?? [];

// The first native chord's keys, for hints.
export const hint = (id: ShortcutId) => {
  const s = SHORTCUTS.find((x) => x.id === id);
  const chord = s ? (native(s.keys)[0] ?? s.keys[0]) : undefined;
  return chord ? keyLabels(chord) : [];
};

export const chordOf = (e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">) => {
  const mods = [e.metaKey && "Meta", e.ctrlKey && "Control", e.altKey && "Alt"].filter(Boolean);
  // Shift is part of the chord for letters, already baked into symbols ("?", "/").
  const key = e.key.length === 1 && /[a-z]/i.test(e.key) ? e.key.toLowerCase() : e.key;
  if (e.shiftKey && /^[a-z]$/.test(key)) mods.push("Shift");
  return [...mods, key].join("+");
};

// What a key press means to the player. A chord with a modifier is the
// browser's, and "=" is the + key without its Shift.
export const playerShortcut = (
  e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): ShortcutId | undefined => {
  if (e.metaKey || e.ctrlKey || e.altKey) return undefined;
  const chord = /^[0-9]$/.test(e.key) ? DIGITS : e.key === "=" ? "+" : chordOf(e);
  // Tab and Escape move focus first; what is left of Escape closes.
  return SHORTCUTS.find((s) => s.group === "player" && s.id !== "player.focus" && s.keys.includes(chord))?.id;
};

export const typing = (t: EventTarget | null) =>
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

// One Tab stop for a row or grid of cards: the card last focused in it, else
// the first; the arrow keys (rowKeyNav, gridKeyNav) do the rest. A ref callback
// on the container; it writes tabindex to the DOM rather than through props so
// cards coming and going keep exactly one stop. A focused card that leaves (a
// mark took it off Continue watching) hands focus to its neighbour.
export const roving = (box: HTMLElement | null) => {
  if (!box) return;
  const state: { last?: HTMLElement; at: number } = { at: 0 };
  const sync = () => {
    const cards = [...box.querySelectorAll<HTMLElement>("[data-card]")];
    const gone = state.last !== undefined && !state.last.isConnected;
    const stop = cards.find((c) => c === state.last) ?? cards[gone ? Math.min(state.at, cards.length - 1) : 0];
    cards.forEach((c) => (c.tabIndex = c === stop ? 0 : -1));
    if (gone && stop && document.activeElement === document.body) stop.focus({ preventScroll: true });
    if (gone) state.last = stop;
  };
  const focused = (e: FocusEvent) => {
    if (!(e.target instanceof HTMLElement) || !e.target.matches("[data-card]")) return;
    state.last = e.target;
    state.at = [...box.querySelectorAll("[data-card]")].indexOf(e.target);
    sync();
  };
  sync();
  const seen = new MutationObserver(sync);
  seen.observe(box, { childList: true, subtree: true });
  box.addEventListener("focusin", focused);
  return () => {
    seen.disconnect();
    box.removeEventListener("focusin", focused);
  };
};

// Roving focus across stacked rows (`[data-row]`), like a TV remote: left and
// right move within the row, up and down to the same place in the row above
// or below. Attach to each row's onKeyDown.
export const rowKeyNav = (e: React.KeyboardEvent<HTMLElement>) => {
  const row = e.currentTarget;
  const cardsOf = (r: Element) => [...r.querySelectorAll<HTMLElement>("[data-card]")];
  const cards = cardsOf(row);
  const i = cards.findIndex((c) => c === document.activeElement);
  if (i < 0) return;
  const rows = [...(row.closest("main") ?? document).querySelectorAll("[data-row]")].filter(
    (r) => cardsOf(r).length > 0,
  );
  const across = (d: number) => {
    const other = rows[rows.indexOf(row) + d];
    const them = other ? cardsOf(other) : [];
    return them[Math.min(i, them.length - 1)];
  };
  const next: Record<string, () => HTMLElement | undefined> = {
    ArrowRight: () => cards[i + 1],
    ArrowLeft: () => cards[i - 1],
    ArrowDown: () => across(1),
    ArrowUp: () => across(-1),
    Home: () => cards[0],
    End: () => cards.at(-1),
  };
  const target = next[e.key]?.();
  if (!target) return;
  e.preventDefault();
  target.focus({ preventScroll: true });
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: still ? "auto" : "smooth" });
};
