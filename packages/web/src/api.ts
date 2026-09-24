import type {
  AddRequest,
  AddResult,
  ApiError as WireError,
  Candidates,
  CastDevice,
  CastLoad,
  CastSession,
  CastState,
  CastSubtitles,
  Check,
  Follow,
  FollowRequest,
  Deleted,
  ClientsView,
  QualityView,
  HealthReport,
  IndexerSpec,
  IndexerView,
  Indexing,
  Pending,
  ItemDetail,
  Download,
  DownloadDetail,
  Outcome,
  PlayLink,
  LibraryRow,
  MediaFile,
  Role,
  SearchHit,
  Skip,
  Snapshot,
  SubtitleTrack,
  TrackersView,
  LibraryView,
  DirsView,
  RatingSource,
  DeviceSessionView,
  DeviceAsk,
  UserPrefs,
  UserView,
  PlaybackEvent,
  WatchMark,
  WatchReport,
  WatchState,
  WatchView,
} from "@skoop/api";
import { backoff } from "@skoop/core/backoff";
import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch, login, session, withToken } from "@/auth";
import { debug } from "@/debug";
import { m as msg } from "@/paraglide/messages";

// The web's part of QualityView, sent back whole.
export type ProfileLayer = NonNullable<QualityView["profiles"][number]["layer"]>;
export type QualityOverlay = { profile?: string; profiles: Record<string, ProfileLayer> };

export type {
  AddRequest,
  AddResult,
  Candidates,
  CastDevice,
  CastSession,
  CastState,
  CastSubtitles,
  Check,
  Deleted,
  ClientsView,
  QualityView,
  HealthReport,
  IndexerSpec,
  IndexerView,
  Indexing,
  Pending,
  ItemDetail,
  DownloadDetail,
  LibraryRow,
  MediaFile,
  Outcome,
  PlayLink,
  Role,
  SearchHit,
  Skip,
  Snapshot,
  TrackersView,
  LibraryView,
  DirsView,
  RatingSource,
  UserPrefs,
  UserView,
  WatchState,
  WatchView,
};
export type ApiError = WireError["error"];
export type Res<T> = { ok: true; data: T } | { ok: false; error: ApiError };

// Refusals the daemon names by code are worded here; anything else keeps the daemon's English.
const REFUSALS: Record<string, (p: Record<string, string | number>) => string> = {
  profile_from_config: () => msg.err_profile_from_config(),
  profile_from_config_named: (p) => msg.err_profile_from_config_named({ name: p.name ?? "" }),
  profile_is_builtin: (p) => msg.err_profile_is_builtin({ name: p.name ?? "" }),
  profile_unresolved: (p) => msg.err_profile_unresolved({ name: p.name ?? "" }),
  client_from_config: () => msg.err_client_from_config(),
  roots_nested: () => msg.err_roots_nested(),
  root_not_writable: (p) => msg.err_root_not_writable({ dir: p.dir ?? "" }),
  last_owner: () => msg.err_last_owner(),
  trackers_from_config: () => msg.err_trackers_from_config(),
  indexer_from_config: (p) => msg.err_indexer_from_config({ name: p.name ?? "" }),
  download_not_downloading: (p) => msg.err_download_not_downloading({ id: p.id ?? "", state: p.state ?? "" }),
};
const worded = (e: ApiError): ApiError => {
  const word = e.code === undefined ? undefined : REFUSALS[e.code];
  return word ? { ...e, message: word(e.params ?? {}) } : e;
};

const call = async <T>(path: string, init?: RequestInit): Promise<Res<T>> => {
  try {
    const res = await authFetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.ok) return { ok: true, data: body as T };
    const error =
      typeof body === "object" && body !== null && "error" in body
        ? worded(body.error as ApiError)
        : { scope: "http", message: `${res.status} ${res.statusText}` };
    debug("[api]", init?.method ?? "GET", path, res.status, error);
    return { ok: false, error };
  } catch (e) {
    debug("[api]", init?.method ?? "GET", path, e);
    return { ok: false, error: { scope: "network", message: e instanceof Error ? e.message : String(e) } };
  }
};

const json = (body: unknown, method = "POST"): RequestInit => ({ method, body: JSON.stringify(body) });

// A W3C traceparent for one playback attempt, so its requests and the events
// it reports are one trace in the daemon's telemetry. Flagged sampled: the
// daemon follows the caller's choice.
const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
export const traceparent = () => `00-${hex(16)}-${hex(8)}-01`;

// The detail the sheet asks for on open, started while the pointer rests on
// a card. Consumed once: a second `item` call after an action fetches fresh.
let warm: { imdbId: string; res: Promise<Res<ItemDetail>> } | undefined;
const item = (imdbId: string) => call<ItemDetail>(`/api/items/${imdbId}`);
export const prefetchItem = (imdbId: string) => {
  if (warm?.imdbId !== imdbId) warm = { imdbId, res: item(imdbId) };
};

export const api = {
  status: () => call<Snapshot>("/api/status"),
  library: () => call<LibraryRow[]>("/api/library"),
  search: (q: string, kind?: SearchHit["kind"]) => {
    const p = new URLSearchParams({ q });
    if (kind) p.set("kind", kind);
    return call<SearchHit[]>(`/api/search?${p}`);
  },
  item: (imdbId: string) => {
    if (warm?.imdbId !== imdbId) return item(imdbId);
    const { res } = warm;
    warm = undefined;
    return res;
  },
  play: (imdbId: string) => call<PlayLink[]>(`/api/items/${imdbId}/play`),
  files: (imdbId: string) => call<MediaFile[]>(`/api/items/${imdbId}/files`),
  index: (imdbId: string, key: string) =>
    call<{ queued: number }>(`/api/items/${imdbId}/index/${key}`, { method: "POST" }),
  deleteTitle: (imdbId: string) => call<Deleted>(`/api/items/${imdbId}`, { method: "DELETE" }),
  deleteEpisode: (imdbId: string, key: string) =>
    call<{ removed: string[] }>(`/api/items/${imdbId}/episodes/${key}`, { method: "DELETE" }),
  candidates: (imdbId: string, o: { season?: number; episode?: number; quality?: string }) => {
    const p = new URLSearchParams();
    if (o.season !== undefined) p.set("season", String(o.season));
    if (o.episode !== undefined) p.set("episode", String(o.episode));
    if (o.quality !== undefined) p.set("quality", o.quality);
    return call<Candidates>(`/api/items/${imdbId}/candidates?${p}`);
  },
  add: (r: AddRequest) => call<AddResult>("/api/downloads", json(r)),
  download: (id: number) => call<DownloadDetail>(`/api/downloads/${id}`),
  abandon: (id: number, keepFiles: boolean) =>
    call<Download>(`/api/downloads/${id}${keepFiles ? "?keepFiles" : ""}`, { method: "DELETE" }),
  pause: (id: number, paused: boolean) =>
    call<Download>(`/api/downloads/${id}`, { method: "PATCH", body: JSON.stringify({ paused }) }),
  enrich: (id: number) => call<unknown>(`/api/downloads/${id}/enrich`, { method: "POST" }),
  follow: (r: FollowRequest) => call<Follow>("/api/follows", json(r)),
  setFollow: (id: number, state: Follow["state"]) =>
    call<Follow>(`/api/follows/${id}`, { method: "PATCH", body: JSON.stringify({ state }) }),
  unfollow: (id: number) => call<{ deleted: boolean }>(`/api/follows/${id}`, { method: "DELETE" }),
  // Settings: owner only (settings:*, users:*); `can()` in auth says whether to show them.
  indexers: {
    list: () => call<IndexerView[]>("/api/indexers"),
    save: (name: string, spec: IndexerSpec, enabled = true) =>
      call<IndexerView>("/api/indexers", json({ name, spec, enabled })),
    update: (name: string, patch: { enabled?: boolean; spec?: IndexerSpec }) =>
      call<IndexerView>(`/api/indexers/${encodeURIComponent(name)}`, json(patch, "PATCH")),
    remove: (name: string) =>
      call<{ deleted: boolean }>(`/api/indexers/${encodeURIComponent(name)}`, { method: "DELETE" }),
    test: (name: string, spec?: IndexerSpec) => call<Check>("/api/indexers/test", json({ name, spec })),
  },
  trackers: {
    get: () => call<TrackersView>("/api/settings/trackers"),
    set: (trackers: string[]) => call<TrackersView>("/api/settings/trackers", json({ trackers }, "PUT")),
  },
  clients: {
    get: () => call<ClientsView>("/api/settings/clients"),
    set: (external: NonNullable<ClientsView["external"]>) =>
      call<ClientsView>("/api/settings/clients", json(external, "PUT")),
    clear: () => call<ClientsView>("/api/settings/clients", { method: "DELETE" }),
  },
  quality: {
    get: () => call<QualityView>("/api/settings/quality"),
    set: (overlay: QualityOverlay) => call<QualityView>("/api/settings/quality", json(overlay, "PUT")),
  },
  roots: {
    get: () => call<LibraryView>("/api/settings/library"),
    set: (patch: Partial<Record<"movies" | "series", string>>) =>
      call<LibraryView>("/api/settings/library", json(patch, "PUT")),
    dirs: (path: string) => call<DirsView>(`/api/settings/library/dirs?path=${encodeURIComponent(path)}`),
  },
  health: (remote: boolean) => call<HealthReport>(`/api/health${remote ? "?remote" : ""}`),
  // The signed-in user's choices the daemon acts on, unlike the browser-local Prefs.
  // A viewer's timing nudge on a subtitle track, kept with the file for everyone.
  nudge: (imdbId: string, key: string, id: string, seconds: number) =>
    call<SubtitleTrack>(`/media/${imdbId}/${key}/subs/${id}/offset`, json({ seconds }, "PUT")),
  me: {
    prefs: () => call<UserPrefs>("/api/me/prefs"),
    setPrefs: (patch: Partial<UserPrefs>) => call<UserPrefs>("/api/me/prefs", json(patch, "PATCH")),
    devices: () => call<DeviceSessionView[]>("/api/me/devices"),
    revokeDevice: (family: string) =>
      call<unknown>(`/api/me/devices/${encodeURIComponent(family)}`, { method: "DELETE" }),
  },
  watch: {
    get: () => call<WatchState>("/api/watch"),
    // `trace` puts the report in the playback's trace, beside the requests it made.
    report: (imdbId: string, key: string, r: WatchReport, trace?: string) =>
      call<unknown>(`/api/watch/${imdbId}/${key}`, {
        ...json(r, "PUT"),
        ...(trace ? { headers: { traceparent: trace } } : {}),
      }),
    mark: (imdbId: string, m: WatchMark) => call<unknown>(`/api/watch/${imdbId}`, json(m, "PUT")),
  },
  playback: (imdbId: string, key: string, e: PlaybackEvent, trace: string) =>
    call<unknown>(`/api/playback/${imdbId}/${key}`, { ...json(e), headers: { traceparent: trace } }),
  users: {
    list: () => call<UserView[]>("/api/users"),
    create: (u: { name: string; role: Role; password: string }) => call<UserView>("/api/users", json(u)),
    update: (id: number, patch: { name?: string; role?: Role; password?: string }) =>
      call<UserView>(`/api/users/${id}`, json(patch, "PATCH")),
    remove: (id: number) => call<{ deleted: boolean }>(`/api/users/${id}`, { method: "DELETE" }),
  },
  cast: {
    state: () => call<CastState>("/api/cast"),
    load: (device: string, o: CastLoad) => call<CastSession>(`/api/cast/${device}/load`, json(o)),
    command: (
      device: string,
      c:
        | { type: "play" | "pause" | "stop" }
        | { type: "seek"; seconds: number }
        | ({ type: "subtitles" } & CastSubtitles),
    ) => call<CastState>(`/api/cast/${device}`, json(c)),
  },
};

// Where the daemon serves a library file: raw (Range, for download and
// direct play), as an HLS playlist, or one of its subtitles. `viewer` keeps
// two players on one file from sharing an ffmpeg. The cookie authenticates
// requests from this page; the stream URLs also carry the media token, since
// they are handed to AirPlay, Cast and external players, which have no cookie.
export const mediaUrl = {
  // `trace` rides in the URL: a <video> cannot send the header.
  file: (imdbId: string, key: string, o: { download?: boolean; trace?: string } = {}) => {
    const p = new URLSearchParams(o.trace ? { traceparent: o.trace } : {});
    if (o.download) p.set("download", "");
    return withToken(`/media/${imdbId}/${key}/file${p.size ? `?${p}` : ""}`);
  },
  // The master carries the subtitle renditions a TV needs (`sub` is the one
  // marked default); the plain media playlist is for hls.js, which draws
  // none and would only be confused by them.
  hls: (
    imdbId: string,
    key: string,
    o: { viewer: string; audio?: number; aac: boolean; sub?: string; master: boolean; trace?: string },
  ) => {
    const p = new URLSearchParams({ s: o.viewer });
    if (o.trace) p.set("traceparent", o.trace);
    if (o.audio !== undefined) p.set("audio", String(o.audio));
    if (o.aac) p.set("aac", "");
    if (o.sub && o.master) p.set("sub", o.sub);
    return withToken(`/media/${imdbId}/${key}/hls/${o.master ? "master" : "index"}.m3u8?${p}`);
  },
  subs: (imdbId: string, key: string, id: string) => `/media/${imdbId}/${key}/subs/${id}`,
  sheet: (imdbId: string, key: string, n: number) => `/media/${imdbId}/${key}/trickplay/${n}`,
};

// The signed-in user's positions and marks, fetched by the caller: on mount
// and when playback ends (App.tsx). A failed fetch reads as nothing watched
// so nothing waits on it.
export const useWatch = (): [WatchState | undefined, () => void] => {
  const [state, setState] = useState<WatchState | undefined>(undefined);
  const refresh = useCallback(() => {
    void api.watch.get().then((r) => setState(r.ok ? r.data : { rows: [], next: {}, hidden: {}, resume: [] }));
  }, []);
  return [state, refresh];
};

export type Live = {
  snapshot?: Snapshot;
  library?: LibraryRow[];
  cast?: CastState;
  // The last TV that asked to sign in; a prompt, not state, so it is never re-fetched.
  device?: DeviceAsk;
  connected: boolean;
  error?: ApiError;
};

// One EventSource for the whole app. The daemon pushes a full snapshot on
// every change (and every few seconds while downloading) and the library
// listing when a background metadata refresh lands; the initial state is a
// plain fetch so the page renders before the stream settles. When the
// stream drops, poll until it is back, less and less often.
const RETRY = { baseMs: 2_000, maxMs: 30_000 };
export const useLive = (): Live => {
  const [live, setLive] = useState<Live>({ connected: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const load = () => {
      void api
        .status()
        .then((r) => setLive((l) => (r.ok ? { ...l, snapshot: r.data, error: undefined } : { ...l, error: r.error })));
      void api.library().then((r) => setLive((l) => (r.ok ? { ...l, library: r.data } : l)));
      void api.cast.state().then((r) => setLive((l) => (r.ok ? { ...l, cast: r.data } : l)));
    };
    load();
    // The cookie authenticates the stream. A 401 (the cookie lapsed while
    // the tab slept) ends the browser's own reconnection, so the stream is
    // reopened once the session is renewed.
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
        setLive((l) => ({ ...l, connected: true }));
        // A reconnect may have missed pushes; the first open has nothing to catch up on.
        if (es.opened) load();
        es.opened = true;
      });
      next.addEventListener("status", (e: MessageEvent<string>) =>
        setLive((l) => ({ ...l, snapshot: JSON.parse(e.data) as Snapshot, error: undefined })),
      );
      next.addEventListener("library", (e: MessageEvent<string>) =>
        setLive((l) => ({ ...l, library: JSON.parse(e.data) as LibraryRow[] })),
      );
      next.addEventListener("cast", (e: MessageEvent<string>) =>
        setLive((l) => ({ ...l, cast: JSON.parse(e.data) as CastState })),
      );
      next.addEventListener("device", (e: MessageEvent<string>) =>
        setLive((l) => ({ ...l, device: JSON.parse(e.data) as DeviceAsk })),
      );
      // Only a lasting outage is worth an icon.
      next.addEventListener("error", () => {
        debug("[events] lost", { closed: next.readyState === EventSource.CLOSED, fails: lost.fails });
        clearTimeout(lost.t);
        lost.t = setTimeout(() => setLive((l) => ({ ...l, connected: false })), 3_000);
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
  }, []);

  return live;
};
