import { attemptAsync } from "@skoop/std/result";
import { useCallback, useRef } from "react";

// Seconds of media buffered past the playhead.
export const ahead = (v: HTMLVideoElement) => {
  const { buffered: b, currentTime: t } = v;
  const at = [...Array(b.length).keys()].find((i) => b.start(i) <= t + 0.5 && t <= b.end(i));
  return at === undefined ? 0 : b.end(at) - t;
};
// The browser resumes from a stall on the first frame it gets, so a segment
// arriving late shows as a flicker of spinner and video; instead a stall
// holds until this much is in hand. A paused element may stop fetching
// before that, hence the cap on how long to wait for it.
const MIN_AHEAD = 5;
const HOLD_MAX = 8_000;

// `hold` is set while a stall holds playback: paused under the hood, not for
// the user. `onGiveUp` runs when the resume is refused. `end` is where the
// media ends, which only excuses a short buffer near it: the element's own
// duration is the download front for a file still downloading.
export const useHold = (onGiveUp: () => void) => {
  const hold = useRef<{ timer: ReturnType<typeof setInterval>; resuming: boolean }>(undefined);
  const release = useCallback(() => {
    if (hold.current) clearInterval(hold.current.timer);
    hold.current = undefined;
  }, []);
  const stall = (v: HTMLVideoElement, end = v.duration) => {
    if (hold.current || v.paused) return;
    const since = Date.now();
    const timer = setInterval(() => {
      if (!hold.current || hold.current.resuming) return;
      const got = ahead(v);
      const need = Math.min(MIN_AHEAD, (end || Infinity) - v.currentTime - 0.5);
      if (got < need && !(Date.now() - since > HOLD_MAX && got > 1)) return;
      hold.current = { ...hold.current, resuming: true };
      void attemptAsync("player", v.play()).orTee(() => {
        release();
        onGiveUp();
      });
    }, 200);
    hold.current = { timer, resuming: false };
    v.pause();
  };
  return { hold, release, stall };
};
