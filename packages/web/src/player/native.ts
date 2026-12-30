import { attemptAsync, type Failure, okAsync, type RA } from "@skoop/std/result";
import { toast } from "@skoop/ui";
import type { MediaFile } from "@skoop/contract";
import { m as msg } from "@/paraglide/messages";

// What packages/desktop forwards from libmpv as the `mpv` event. Values are
// mpv's string forms ("yes", "12.345000"); null is unavailable.
export type MpvEvent =
  | { kind: "property"; name: string; value: string | null }
  | { kind: "file-loaded" }
  | { kind: "playback-restart" }
  | { kind: "end-file"; reason: "eof" | "stop" | "quit" | "error" | "redirect"; error: string | null };

declare global {
  interface Window {
    __TAURI__?: {
      core?: { invoke?: (cmd: string, args: Record<string, unknown>) => Promise<unknown> };
      event?: { listen?: (event: "mpv", handler: (e: { payload: MpvEvent }) => void) => Promise<() => void> };
    };
    // Set by packages/desktop's init script.
    skoopDesktop?: { ipc: number; version: string };
  }
}

// Sent in the order called: the shell runs each on a thread of its own, so a
// call waits for the one before. What opens a file and hears about it says so
// when the shell will not (`failed`, `on`), as the event of a file that would not open.
export type Mpv = {
  command: (args: string[], failed?: (e: MpvEvent) => void) => void;
  set: (name: string, value: string) => void;
  get: (names: string[]) => RA<(string | undefined)[]>;
  listen: (on: (e: MpvEvent) => void, ready: () => void) => () => void;
};

// The lowest IPC level of packages/desktop (IPC_LEVEL in main.rs) whose
// commands and events this page speaks.
const DESKTOP_IPC = 1;
const tooOld = () => (window.skoopDesktop?.ipc ?? 0) < DESKTOP_IPC;

// The desktop shell's IPC; undefined in a browser, and in a shell too old for
// this page, which then behaves as a browser.
export const desktop = () => (typeof window === "undefined" || tooOld() ? undefined : window.__TAURI__);

// One of the shell's other commands; resolves to undefined in a browser.
export const shell = (cmd: string, args: Record<string, unknown> = {}): RA<unknown> =>
  attemptAsync("desktop", Promise.resolve(desktop()?.core?.invoke?.(cmd, args)));

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null ? { ...v } : undefined;

// The server the shell shows; `fresh` (the built-in server only) is where a
// new library goes, `setupCode` its current code while it has no owner.
export type ShellServer = {
  local: boolean;
  url: string;
  fresh?: { movies: string; series: string };
  setupCode?: string;
};

export const shellServer = (): RA<ShellServer | undefined> =>
  shell("server_info").map((v) => {
    const o = record(v);
    if (typeof o?.url !== "string") return undefined;
    const f = record(o.fresh);
    const fresh =
      typeof f?.movies === "string" && typeof f.series === "string"
        ? { movies: f.movies, series: f.series }
        : undefined;
    const setupCode = typeof o.setup_code === "string" ? o.setup_code : undefined;
    return { local: o.mode === "this-computer", url: o.url, fresh, setupCode };
  });

// Library roots read from folders picked in the shell's native picker.
export type PickedRoot = { path: string; kind: "movies" | "series"; copies: boolean };

export const pickFolders = (): RA<PickedRoot[]> =>
  shell("pick_folders").map((v) =>
    (Array.isArray(v) ? v : []).flatMap((x): PickedRoot[] => {
      const r = record(x);
      if (typeof r?.path !== "string" || (r.kind !== "movies" && r.kind !== "series")) return [];
      return [{ path: r.path, kind: r.kind, copies: r.copies === true }];
    }),
  );

const DESKTOP_RELEASES = "https://github.com/elsmr/skoop/releases?q=desktop-v&expanded=true";
const DESKTOP_UPDATE_OFFERED = "skoop.desktop-update-offered";

// Once per session: a shell too old for this page still works as a browser.
export const offerDesktopUpdate = () => {
  if (!window.__TAURI__ || !tooOld() || sessionStorage.getItem(DESKTOP_UPDATE_OFFERED)) return;
  sessionStorage.setItem(DESKTOP_UPDATE_OFFERED, "1");
  toast(msg.desktop_too_old({ version: window.skoopDesktop?.version ?? "" }), {
    description: msg.desktop_too_old_hint(),
    action: { label: msg.update_app(), onClick: () => window.open(DESKTOP_RELEASES, "_blank") },
  });
};

export type MenuAction = { id: string; label: string; run: () => void };

// In the desktop shell, a handler that opens `actions` as a native menu at
// the pointer and runs the chosen one; undefined leaves the browser's own menu.
export const nativeMenu = (actions: MenuAction[]) => {
  const invoke = desktop()?.core?.invoke;
  if (!invoke || actions.length === 0) return undefined;
  const items = actions.map(({ id, label }) => ({ id, label }));
  return (e: { preventDefault: () => void }) => {
    e.preventDefault();
    void attemptAsync("context_menu", invoke("context_menu", { items })).map((id) =>
      actions.find((a) => a.id === id)?.run(),
    );
  };
};

// One line for every player: the one leaving stops mpv before the next one's file opens.
const sent: { last: RA<unknown> } = { last: okAsync(undefined) };

// Inside the desktop shell, which plays through libmpv drawn under the
// webview; undefined in a browser.
export const connectMpv = (): Mpv | undefined => {
  const tauri = desktop();
  const invoke = tauri?.core?.invoke;
  const listen = tauri?.event?.listen;
  if (!invoke || !listen) return undefined;
  const refused = (cmd: string, failed?: (e: MpvEvent) => void) => (f: Failure) => {
    console.debug("[mpv]", cmd, f.message);
    failed?.({ kind: "end-file", reason: "error", error: msg.desktop_playback_failed({ error: f.message }) });
  };
  const send = (cmd: string, args: Record<string, unknown>, failed?: (e: MpvEvent) => void) => {
    const next = () => attemptAsync("mpv", invoke(cmd, args));
    sent.last = sent.last
      .andThen(next)
      .orTee(refused(cmd, failed))
      .orElse(() => okAsync(undefined));
  };
  return {
    command: (args, failed) => send("mpv_command", { args }, failed),
    set: (name, value) => send("mpv_set", { name, value }),
    get: (names) =>
      attemptAsync("mpv", invoke("mpv_get", { names })).map((vs) =>
        names.map((_, i) => {
          const v: unknown = Array.isArray(vs) ? vs[i] : undefined;
          return typeof v === "string" ? v : undefined;
        }),
      ),
    listen: (on, ready) => {
      const off = attemptAsync(
        "mpv",
        listen("mpv", (e) => on(e.payload)),
      )
        .map((unlisten) => {
          ready();
          return unlisten;
        })
        .orTee(refused("listen", on));
      return () => void off.map((unlisten) => unlisten());
    },
  };
};

export type MpvPatch = {
  time?: number;
  duration?: number;
  buffered?: number;
  paused?: boolean;
  waiting?: boolean;
  ended?: boolean;
  error?: string;
};

const seconds = (value: string | null) => {
  const n = value === null ? Number.NaN : Number(value);
  return Number.isFinite(n) ? n : undefined;
};
// Volume and mute are left out: the page is their only writer, and echoing
// them back would fight a slider being dragged.
const propertyPatch = (name: string, value: string | null): MpvPatch => {
  const n = seconds(value);
  const yes = value === "yes";
  switch (name) {
    case "time-pos":
      return n === undefined ? {} : { time: n };
    case "duration":
      return n === undefined ? {} : { duration: n };
    case "demuxer-cache-time":
      return n === undefined ? {} : { buffered: n };
    case "pause":
      return { paused: yes };
    case "paused-for-cache":
      return { waiting: yes };
    case "seeking":
      return yes ? { waiting: true } : {};
    case "eof-reached":
      return yes ? { ended: true } : {};
    default:
      return {};
  }
};

// The player state an mpv event changes.
export const mpvPatch = (e: MpvEvent): MpvPatch => {
  switch (e.kind) {
    case "property":
      return propertyPatch(e.name, e.value);
    case "playback-restart":
      return { waiting: false, ended: false };
    case "end-file":
      return e.reason === "eof" ? { paused: true, ended: true } : e.reason === "error" ? { error: e.error ?? "" } : {};
    case "file-loaded":
      return {};
  }
};

// mpv numbers tracks per type from 1, in the order the file has them; the
// daemon lists audio streams in that order too.
export const aidOf = (audioIdx: number) => String(audioIdx + 1);
// An embedded track's `sid`, or "no" for none; undefined for a sidecar, which
// mpv has to be given (sub-add).
export const sidOf = (file: MediaFile, id: string | undefined): string | undefined => {
  if (id === undefined) return "no";
  const i = file.subtitles.filter((s) => s.source === "embedded").findIndex((s) => s.id === id);
  return i < 0 ? undefined : String(i + 1);
};
