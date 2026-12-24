import { useEffect, useEffectEvent } from "react";
import { creditsAt } from "@/player/Skips";
import type { MediaFile } from "@skoop/contract";
import { reportWatch } from "@/api/watch";

// Where this user is in the file, told to the daemon every ten seconds of
// playback and on each pause, not every timeupdate: `onProgress` writes it
// to the URL, which browsers rate-limit. Into the credits is watched,
// whatever the daemon's own rule would say of the position. `at` reads the
// position now (the TV's or the <video>'s), undefined before anything has
// played; `last` is the position to leave with.
export const useProgress = (o: {
  imdbId: string;
  file: MediaFile;
  time: number;
  paused: boolean;
  duration: number;
  at: () => number | undefined;
  last: () => number;
  trace: () => string | undefined;
  onProgress?: (seconds: number) => void;
  // Runs on unmount, before the last report: leaving the TV when playback does not carry on.
  onLeave: () => void;
}) => {
  const tell = (t: number, d: number) =>
    void reportWatch(
      o.imdbId,
      o.file.key,
      creditsAt(o.file.skips, t) ? { watched: true } : { position: t, duration: d || undefined },
      o.trace(),
    );
  const tick = Math.floor(o.time / 10);
  const report = useEffectEvent(() => {
    const t = o.at();
    if (t === undefined) return;
    o.onProgress?.(t);
    tell(t, o.duration);
  });
  useEffect(() => report(), [tick, o.paused]);
  // Closing mid-episode is the position that matters most; the last tick
  // may be nine seconds stale.
  const leave = useEffectEvent(() => {
    o.onLeave();
    const t = o.last();
    if (t > 0) tell(t, o.duration);
  });
  useEffect(() => () => leave(), []);
};
