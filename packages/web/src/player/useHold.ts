import { attemptAsync } from "@skoop/std/result";
import { useCallback, useRef } from "react";

// A play() that lost to a pause() after it: a new stall, a skip or the viewer
// has playback now, and says so itself. Anything else is the browser refusing.
export const interrupted = (f: { cause?: unknown }) => f.cause instanceof DOMException && f.cause.name === "AbortError";

// A hole this short does not end what is in hand: where two loaded stretches meet, a few frames can be missing (openGop.ts).
export const HOLE = 0.5;
// Seconds of media buffered past the playhead.
export const ahead = ({ buffered: b, currentTime: t }: Pick<HTMLVideoElement, "buffered" | "currentTime">) => {
  const end = [...Array(b.length).keys()].reduce((to, i) => (b.start(i) <= to + HOLE ? Math.max(to, b.end(i)) : to), t);
  return end - t;
};
// The browser resumes from a stall on the first frame it gets, so a segment
// arriving late shows as a flicker of spinner and video; instead a stall
// holds until this much is in hand. A paused element may stop fetching
// before that (WebKit does after one segment), so once the browser has enough
// by its own count and nothing more comes, that will do; and there is a cap on
// how long to wait for it.
const MIN_AHEAD = 5;
const STILL_MS = 1_000;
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
    // Firefox says it waits after every seek, with plenty in hand; that one it gets over by itself.
    if (hold.current || v.paused || ahead(v) >= MIN_AHEAD) return;
    const since = Date.now();
    const seen = { ahead: 0, at: since };
    const timer = setInterval(() => {
      if (!hold.current || hold.current.resuming) return;
      const got = ahead(v);
      const need = Math.min(MIN_AHEAD, (end || Infinity) - v.currentTime - 0.5);
      const now = Date.now();
      if (got > seen.ahead) Object.assign(seen, { ahead: got, at: now });
      const still = v.readyState === HTMLMediaElement.HAVE_ENOUGH_DATA && now - seen.at > STILL_MS;
      if (got < need && !((still || now - since > HOLD_MAX) && got > 1)) return;
      hold.current = { ...hold.current, resuming: true };
      void attemptAsync("player", v.play()).orTee((f) => {
        if (interrupted(f)) return;
        release();
        onGiveUp();
      });
    }, 200);
    hold.current = { timer, resuming: false };
    v.pause();
  };
  return { hold, release, stall };
};
