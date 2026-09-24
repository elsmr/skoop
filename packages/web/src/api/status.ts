import type { CastState, DeviceAsk, LibraryRow, Snapshot } from "@skoop/contract";
import { backoff } from "@skoop/core/backoff";
import { create } from "zustand";
import { cast } from "@/api/cast";
import { type ApiError, call } from "@/api/http";
import { login, session } from "@/auth";
import { debug } from "@/debug";

export type Live = {
  snapshot?: Snapshot;
  library?: LibraryRow[];
  cast?: CastState;
  // The last TV that asked to sign in; a prompt, not state, so it is never re-fetched.
  device?: DeviceAsk;
  connected: boolean;
  error?: ApiError;
};
export const useLive = create<Live>(() => ({ connected: false }));

// One EventSource for the whole app, opened by App and closed by what this
// returns. The daemon pushes a full snapshot on every change (and every few
// seconds while downloading) and the library listing when a background
// metadata refresh lands; the initial state is a plain fetch so the page
// renders before the stream settles. When the stream drops, poll until it is
// back, less and less often.
const RETRY = { baseMs: 2_000, maxMs: 30_000 };
export const connectLive = () => {
  const set = useLive.setState;
  const load = () => {
    void call<Snapshot>("/api/status").then((r) =>
      set(r.ok ? { snapshot: r.data, error: undefined } : { error: r.error }),
    );
    void call<LibraryRow[]>("/api/library").then((r) => r.ok && set({ library: r.data }));
    void cast.state().then((r) => r.ok && set({ cast: r.data }));
  };
  load();
  // The cookie authenticates the stream. A 401 (the cookie lapsed while
  // the tab slept) ends the browser's own reconnection, so the stream is
  // reopened once the session is renewed.
  const timer = { current: undefined as ReturnType<typeof setTimeout> | undefined };
  const lost = { t: undefined as ReturnType<typeof setTimeout> | undefined, fails: 0 };
  const es = { current: undefined as EventSource | undefined, closed: false, opened: false };
  const poll = () => {
    load();
    timer.current = setTimeout(poll, backoff(lost.fails++, RETRY));
  };
  const connect = () => {
    if (es.closed) return;
    const next = new EventSource("/events");
    es.current = next;
    next.addEventListener("open", () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      lost.fails = 0;
      clearTimeout(lost.t);
      set({ connected: true });
      // A reconnect may have missed pushes; the first open has nothing to catch up on.
      if (es.opened) load();
      es.opened = true;
    });
    next.addEventListener("status", (e: MessageEvent<string>) =>
      set({ snapshot: JSON.parse(e.data) as Snapshot, error: undefined }),
    );
    next.addEventListener("library", (e: MessageEvent<string>) => set({ library: JSON.parse(e.data) as LibraryRow[] }));
    next.addEventListener("cast", (e: MessageEvent<string>) => set({ cast: JSON.parse(e.data) as CastState }));
    next.addEventListener("device", (e: MessageEvent<string>) => set({ device: JSON.parse(e.data) as DeviceAsk }));
    // Only a lasting outage is worth an icon.
    next.addEventListener("error", () => {
      debug("[events] lost", { closed: next.readyState === EventSource.CLOSED, fails: lost.fails });
      clearTimeout(lost.t);
      lost.t = setTimeout(() => set({ connected: false }), 3_000);
      if (timer.current === undefined) timer.current = setTimeout(poll, backoff(lost.fails++, RETRY));
      if (next.readyState === EventSource.CLOSED)
        setTimeout(() => void session().then((ok) => (ok ? connect() : login())), backoff(lost.fails, RETRY));
    });
  };
  connect();
  return () => {
    es.closed = true;
    es.current?.close();
    clearTimeout(timer.current);
    clearTimeout(lost.t);
  };
};
