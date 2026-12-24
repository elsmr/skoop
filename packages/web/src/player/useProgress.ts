import { useEffect, useEffectEvent } from "react";
import { creditsAt } from "@/player/Skips";
import type { MediaFile, Skip, WatchReport } from "@skoop/contract";
import { reportWatch } from "@/api/watch";

// What a place in the file says to the daemon: into the credits, or at the end,
// is watched, whatever its own rule would say of the position. Leaving for
// another episode before that is not.
export const reportAt = (skips: readonly Skip[], t: number, duration: number, ended: boolean): WatchReport =>
  ended || creditsAt(skips, t) ? { watched: true } : { position: t, duration: duration || undefined };

// Where this user is in the file, told to the daemon every ten seconds of
// playback and on each pause, not every timeupdate: `onProgress` writes it
// to the URL, which browsers rate-limit. `at` reads the
// position now (the TV's or the <video>'s), undefined before anything has
// played; `last` is the position to leave with.
export const useProgress = (o: {
  imdbId: string;
  file: MediaFile;
  time: number;
  paused: boolean;
  duration: number;
  ended: boolean;
  at: () => number | undefined;
  last: () => number;
  trace: () => string | undefined;
  onProgress?: (seconds: number) => void;
  // Runs on unmount, before the last report: leaving the TV when playback does not carry on.
  onLeave: () => void;
}) => {
  const tell = (t: number) =>
    void reportWatch(o.imdbId, o.file.key, reportAt(o.file.skips, t, o.duration, o.ended), o.trace());
  const tick = Math.floor(o.time / 10);
  const report = useEffectEvent(() => {
    const t = o.at();
    if (t === undefined) return;
    o.onProgress?.(t);
    tell(t);
  });
  useEffect(() => report(), [tick, o.paused]);
  // Closing mid-episode is the position that matters most; the last tick
  // may be nine seconds stale.
  const leave = useEffectEvent(() => {
    o.onLeave();
    const t = o.last();
    if (t > 0) tell(t);
  });
  useEffect(() => () => leave(), []);
};
