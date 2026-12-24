import { attempt } from "@skoop/std/result";
import { useEffect, useEffectEvent } from "react";
import { pipReason, type PipReason } from "@/player/pip";

type Actions = {
  toggle: () => void;
  skip: (by: number) => void;
  seek: (t: number) => void;
  next?: () => void;
  // Always registered: with no handler, a browser may float the video on a
  // tab switch by itself.
  pip: (reason: PipReason) => void;
};

// WebKit takes a paused element for a paused player. Held for a skip or a
// stall it is not, and the OS is told so.
export const stillPlaying = () =>
  void attempt("media-session", () => {
    if (navigator.mediaSession) navigator.mediaSession.playbackState = "playing";
  });

// What the OS shows for this playback (Now Playing, lock screen, the
// picture-in-picture window's buttons, hardware keys) and what those do.
// Handlers are set once and do what the latest actions say.
export const useMediaSession = (o: {
  title: string;
  label?: string;
  poster?: string;
  time: number;
  duration: number;
  paused: boolean;
  actions: Actions;
}) => {
  const onPlay = useEffectEvent(() => o.paused && o.actions.toggle());
  const onPause = useEffectEvent(() => !o.paused && o.actions.toggle());
  const onSkip = useEffectEvent((by: number) => o.actions.skip(by));
  const onSeek = useEffectEvent((t: number) => o.actions.seek(t));
  const onNext = useEffectEvent(() => o.actions.next?.());
  const onPip = useEffectEvent((reason: PipReason) => o.actions.pip(reason));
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
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => onPlay()],
      ["pause", () => onPause()],
      ["seekbackward", (d) => onSkip(-(d.seekOffset ?? 10))],
      ["seekforward", (d) => onSkip(d.seekOffset ?? 10)],
      ["seekto", (d) => d.seekTime !== undefined && onSeek(d.seekTime)],
      ["nexttrack", hasNext ? () => onNext() : null],
    ];
    // A browser that lacks an action throws on it; the rest still register.
    for (const [action, h] of handlers) attempt("media-session", () => ms.setActionHandler(action, h));
    attempt("media-session", () =>
      ms.setActionHandler("enterpictureinpicture", (d) => onPip(pipReason(d.enterPictureInPictureReason))),
    );
    return () => {
      for (const [action] of handlers) attempt("media-session", () => ms.setActionHandler(action, null));
      attempt("media-session", () => ms.setActionHandler("enterpictureinpicture", null));
    };
  }, [hasNext]);
  // Told once a second; the OS runs the clock between.
  const second = Math.floor(o.time);
  const place = useEffectEvent(() => {
    const ms = navigator.mediaSession;
    if (!ms?.setPositionState || !Number.isFinite(o.duration) || o.duration <= 0) return;
    // Throws on a position past the duration during a source swap; the next tick corrects it.
    attempt("media-session", () => {
      ms.setPositionState({ duration: o.duration, position: Math.min(o.time, o.duration) });
      ms.playbackState = o.paused ? "paused" : "playing";
    });
  });
  useEffect(() => place(), [second, o.duration, o.paused]);
};
