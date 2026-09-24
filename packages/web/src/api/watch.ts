import type { PlaybackEvent, WatchMark, WatchReport, WatchState } from "@skoop/contract";
import { create } from "zustand";
import { call, json } from "@/api/http";

// The signed-in user's positions and marks, fetched on mount and when
// playback ends (player/PlayerLayer). A failed fetch reads as nothing watched
// so nothing waits on it.
export const useWatch = create<{ watch?: WatchState }>(() => ({}));
export const refreshWatch = () =>
  void call<WatchState>("/api/watch").then((r) =>
    useWatch.setState({ watch: r.ok ? r.data : { rows: [], next: {}, hidden: {}, resume: [] } }),
  );

// `trace` puts the report in the playback's trace, beside the requests it made.
export const reportWatch = (imdbId: string, key: string, r: WatchReport, trace?: string) =>
  call<unknown>(`/api/watch/${imdbId}/${key}`, {
    ...json(r, "PUT"),
    ...(trace ? { headers: { traceparent: trace } } : {}),
  });
export const markWatch = (imdbId: string, m: WatchMark) => call<unknown>(`/api/watch/${imdbId}`, json(m, "PUT"));
export const reportPlayback = (imdbId: string, key: string, e: PlaybackEvent, trace: string) =>
  call<unknown>(`/api/playback/${imdbId}/${key}`, { ...json(e), headers: { traceparent: trace } });
