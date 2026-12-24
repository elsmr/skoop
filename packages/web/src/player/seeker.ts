import { attemptAsync } from "@skoop/std/result";
import { interrupted } from "@/player/useHold";

type Media = Pick<HTMLVideoElement, "currentTime" | "paused" | "readyState" | "play" | "pause">;
type Timer = ReturnType<typeof setTimeout>;

// A frame slower than this may be stood in for by its thumbnail.
const LATE_MS = 150;
// A seek that has not landed by now (nothing there to land on) gives way to a newer one.
const STUCK_MS = 3_000;

// Takes a <video> from place to place while keys are held: never more than one
// seek under way, always ending on the last one asked for. `hold` stops
// playback, sound included, until `settle`; that is the page's doing and not a
// pause, so what the viewer wants meanwhile is `resume`.
export const seeker = (on: { late: (late: boolean) => void; refused: () => void }) => {
  const s: {
    media?: Media;
    want?: number;
    flight?: { to: number; since: number; slow: Timer; stuck: Timer };
    held?: { resume: boolean; settled: boolean };
  } = {};
  const land = () => {
    clearTimeout(s.flight?.slow);
    clearTimeout(s.flight?.stuck);
    s.flight = undefined;
    // On the way to somewhere else, its thumbnail is nearer than this frame.
    if (s.want === undefined) on.late(false);
  };
  const pump = () => {
    const v = s.media;
    // Before there is metadata there is nothing to seek in; loadedmetadata pumps again.
    if (!v || v.readyState === 0) return;
    if (s.want !== undefined && s.flight && Date.now() - s.flight.since >= STUCK_MS) land();
    if (s.want !== undefined && !s.flight) {
      s.flight = {
        to: s.want,
        since: Date.now(),
        slow: setTimeout(() => on.late(true), LATE_MS),
        stuck: setTimeout(pump, STUCK_MS),
      };
      v.currentTime = s.want;
      s.want = undefined;
    }
    if (s.want !== undefined || !s.held?.settled) return;
    const { resume } = s.held;
    s.held = undefined;
    if (resume) void attemptAsync("player", v.play()).orTee((f) => !interrupted(f) && on.refused());
  };
  return {
    attach: (media: Media | null) => {
      s.media = media ?? undefined;
    },
    to: (t: number) => {
      // Settling asks for where the last press went, which is under way or on screen already.
      const there = s.flight ? s.flight.to === t : s.held && s.media && Math.abs(s.media.currentTime - t) < 0.05;
      s.want = there ? undefined : t;
      pump();
    },
    pump,
    landed: () => {
      if (s.flight) land();
      pump();
    },
    hold: (playing: boolean) => {
      s.held = { resume: s.held?.resume ?? playing, settled: false };
      s.media?.pause();
    },
    settle: () => {
      if (s.held) s.held = { ...s.held, settled: true };
      pump();
    },
    // Play or pause, pressed while held: what to do once it settles.
    resume: (playing: boolean) => {
      if (s.held) s.held = { ...s.held, resume: playing };
    },
    held: () => s.held !== undefined,
    // Where it is going, when the element is not there yet.
    going: () => s.want,
    busy: () => s.want !== undefined || s.flight !== undefined,
    // Another source, or none: whatever was under way is over.
    reset: () => {
      s.want = undefined;
      land();
      s.held = undefined;
    },
  };
};
