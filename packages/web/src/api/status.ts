import type { CastState, DeviceAsk, LibraryRow, OrganizeProgress, Snapshot } from "@skoop/contract";
import { type Failure, parseJson } from "@skoop/std/result";
import { backoff } from "@skoop/std/backoff";
import { create } from "zustand";
import { cast } from "@/api/cast";
import { call, everyRow } from "@/api/http";
import { login, session } from "@/auth/session";

export type Live = {
  snapshot?: Snapshot;
  library?: LibraryRow[];
  cast?: CastState;
  // The last TV that asked to sign in; a prompt, not state, so it is never re-fetched.
  device?: DeviceAsk;
  // The latest step of an organize apply, from whichever client started it.
  organize?: OrganizeProgress;
  connected: boolean;
  error?: Failure;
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
    void call<Snapshot>("/api/status").match(
      (snapshot) => set({ snapshot, error: undefined }),
      (error) => set({ error }),
    );
    void everyRow<LibraryRow>("/api/library").map((library) => set({ library }));
    void cast.state().map((state) => set({ cast: state }));
  };
  load();
  // The cookie authenticates the stream. A 401 (the cookie lapsed while
  // the tab slept) ends the browser's own reconnection, so the stream is
  // reopened once the session is renewed.
  const timer: { current: ReturnType<typeof setTimeout> | undefined } = { current: undefined };
  const lost: { t: ReturnType<typeof setTimeout> | undefined; fails: number } = { t: undefined, fails: 0 };
  const es: { current: EventSource | undefined; closed: boolean; opened: boolean } = {
    current: undefined,
    closed: false,
    opened: false,
  };
  const poll = () => {
    load();
    timer.current = setTimeout(poll, backoff(lost.fails++, RETRY));
  };
  const connect = () => {
    if (es.closed) return;
    const next = new EventSource("/events");
    es.current = next;
    // From before the attempt that a 401 answers: a retry of its own follows an error.
    const attempt = { since: Date.now() };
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
    // A message that does not parse is dropped; the next push or poll replaces it.
    next.addEventListener("status", (e: MessageEvent<string>) =>
      parseJson<Snapshot>(e.data).map((snapshot) => set({ snapshot, error: undefined })),
    );
    next.addEventListener("library", (e: MessageEvent<string>) =>
      parseJson<LibraryRow[]>(e.data).map((library) => set({ library })),
    );
    next.addEventListener("cast", (e: MessageEvent<string>) =>
      parseJson<CastState>(e.data).map((state) => set({ cast: state })),
    );
    next.addEventListener("device", (e: MessageEvent<string>) =>
      parseJson<DeviceAsk>(e.data).map((device) => set({ device })),
    );
    next.addEventListener("organize", (e: MessageEvent<string>) =>
      parseJson<OrganizeProgress>(e.data).map((organize) => set({ organize })),
    );
    // Only a lasting outage is worth an icon.
    next.addEventListener("error", () => {
      console.debug("[events] lost", { closed: next.readyState === EventSource.CLOSED, fails: lost.fails });
      clearTimeout(lost.t);
      lost.t = setTimeout(() => set({ connected: false }), 3_000);
      if (timer.current === undefined) timer.current = setTimeout(poll, backoff(lost.fails++, RETRY));
      const { since } = attempt;
      attempt.since = Date.now();
      if (next.readyState === EventSource.CLOSED)
        setTimeout(() => void session(since).then((ok) => (ok ? connect() : login())), backoff(lost.fails, RETRY));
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
