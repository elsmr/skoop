import type { PlaybackEvent, WatchMark, WatchReport, WatchState, WatchView } from "@skoop/contract";
import { type RA, traverse } from "@skoop/std/result";
import { create } from "zustand";
import { call, json } from "@/api/http";

// The signed-in user's positions and marks, fetched on mount and when
// playback ends (player/PlayerLayer). A failed fetch reads as nothing watched
// so nothing waits on it.
export const useWatch = create<{ watch?: WatchState }>(() => ({}));
export const refreshWatch = () =>
  void call<WatchState>("/api/watch")
    .unwrapOr({ rows: [], next: {}, hidden: {}, resume: [] })
    .then((watch) => useWatch.setState({ watch }));

// `trace` puts the report in the playback's trace, beside the requests it made.
export const reportWatch = (imdbId: string, key: string, r: WatchReport, trace?: string) =>
  call<unknown>(`/api/watch/${imdbId}/${key}`, {
    ...json(r, "PUT"),
    ...(trace ? { headers: { traceparent: trace } } : {}),
  });
export const markWatch = (imdbId: string, m: WatchMark) => call<unknown>(`/api/watch/${imdbId}`, json(m, "PUT"));
export const reportPlayback = (imdbId: string, key: string, e: PlaybackEvent, trace: string) =>
  call<unknown>(`/api/playback/${imdbId}/${key}`, { ...json(e), headers: { traceparent: trace } });

// The reports that put a title's rows back as they were `before` a mark: a row
// that changed is reported again, one that appeared is cleared. A hide changes
// no row; it lasts until a row is newer, so the newest is reported again.
const reportOf = (r: WatchView): WatchReport =>
  r.watched ? { watched: true } : { position: r.position, ...(r.duration === null ? {} : { duration: r.duration }) };
export const undoWatch = (
  before: readonly WatchView[],
  now: readonly WatchView[],
  { hidden = false } = {},
): [string, WatchReport][] => {
  const was = new Map(before.map((r) => [r.key, r]));
  const changed = before.filter((r) => {
    const n = now.find((x) => x.key === r.key);
    return n?.watched !== r.watched || n.position !== r.position;
  });
  const newest = before.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return [
    ...(hidden && newest ? [newest] : changed).map((r): [string, WatchReport] => [r.key, reportOf(r)]),
    ...now.filter((r) => !was.has(r.key)).map((r): [string, WatchReport] => [r.key, { watched: false }]),
  ];
};

// Runs a mark on one title and returns its Undo, worked out against the rows
// as they are when Undo is pressed. `before` is read from the daemon, not the
// store: the store may be stale or empty, and a row missing from `before`
// would be unmarked.
export const markUndoable = (imdbId: string, mark: () => RA<unknown>, o?: { hidden?: boolean }) => {
  const rows = () => call<WatchState>("/api/watch").map((w) => w.rows.filter((r) => r.imdbId === imdbId));
  return rows().andThen((before) =>
    mark().map(
      () => () =>
        rows().andThen((now) => traverse(undoWatch(before, now, o), ([key, r]) => reportWatch(imdbId, key, r))),
    ),
  );
};
