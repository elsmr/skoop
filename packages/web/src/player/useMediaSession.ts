import { attempt } from "@skoop/std/result";
import { useEffect, useRef } from "react";

type Actions = {
  toggle: () => void;
  skip: (by: number) => void;
  seek: (t: number) => void;
  next?: () => void;
};

// What the OS shows for this playback (Now Playing, lock screen, the
// picture-in-picture window's buttons, hardware keys) and what those do.
// Handlers read the latest actions through a ref, so they are set once.
export const useMediaSession = (o: {
  title: string;
  label?: string;
  poster?: string;
  time: number;
  duration: number;
  rate: number;
  paused: boolean;
  actions: Actions;
}) => {
  const latest = useRef({ ...o.actions, paused: o.paused });
  latest.current = { ...o.actions, paused: o.paused };
  const hasNext = o.actions.next !== undefined;
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    ms.metadata = new MediaMetadata({
      title: o.title,
      artist: o.label ?? "",
      artwork: o.poster ? [{ src: o.poster }] : [],
    });
  }, [o.title, o.label, o.poster]);
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const a = latest;
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => a.current.paused && a.current.toggle()],
      ["pause", () => !a.current.paused && a.current.toggle()],
      ["seekbackward", (d) => a.current.skip(-(d.seekOffset ?? 10))],
      ["seekforward", (d) => a.current.skip(d.seekOffset ?? 10)],
      ["seekto", (d) => d.seekTime !== undefined && a.current.seek(d.seekTime)],
      ["nexttrack", hasNext ? () => a.current.next?.() : null],
    ];
    // A browser that lacks an action throws on it; the rest still register.
    for (const [action, h] of handlers) attempt("media-session", () => ms.setActionHandler(action, h));
    return () => {
      for (const [action] of handlers) attempt("media-session", () => ms.setActionHandler(action, null));
    };
  }, [hasNext]);
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms?.setPositionState || !Number.isFinite(o.duration) || o.duration <= 0) return;
    // Throws on a position past the duration during a source swap; the next tick corrects it.
    attempt("media-session", () => {
      ms.setPositionState({ duration: o.duration, playbackRate: o.rate, position: Math.min(o.time, o.duration) });
      ms.playbackState = o.paused ? "paused" : "playing";
    });
  }, [Math.floor(o.time), o.duration, o.rate, o.paused]);
};
