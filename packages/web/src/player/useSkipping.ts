import { useEffect, useEffectEvent, useRef, useState } from "react";
import { dragged, press, REPEAT_MS, SETTLE_MS, type Skipping, stepAfter, targetOf } from "@/player/skip";

// Skipping by key and dragging the bar: both gather a distance from where they
// began. A skip holds playback, takes the picture along and settles by itself;
// a drag does neither and lands when it is let go.
export const useSkipping = (o: {
  // Where playback is, and as far as a skip may go.
  at: () => number;
  end: number;
  hold: () => void;
  move: (t: number) => void;
  land: (t: number) => void;
  // Back to where it began.
  cancel: (t: number) => void;
}) => {
  const [skip, setSkip] = useState<Skipping>();
  const held = useRef({ since: 0, last: 0 });
  const by = (seconds: number) => {
    const from = skip?.drag ? undefined : skip;
    const next = press(from, o.at(), seconds, o.end);
    if (!from) o.hold();
    if (!next.stuck) o.move(targetOf(next));
    setSkip(next);
  };
  const settle = () => {
    if (!skip) return;
    setSkip(undefined);
    o.land(targetOf(skip));
  };
  const rested = useEffectEvent(settle);
  useEffect(() => {
    if (!skip || skip.drag) return;
    const t = setTimeout(() => rested(), SETTLE_MS);
    return () => clearTimeout(t);
  }, [skip]);
  return {
    skip,
    by,
    key: (e: Pick<KeyboardEvent, "repeat">, dir: 1 | -1) => {
      const now = performance.now();
      if (e.repeat && now - held.current.last < REPEAT_MS) return;
      held.current = { since: e.repeat ? held.current.since : now, last: now };
      by(dir * stepAfter(now - held.current.since));
    },
    drag: (t: number) => setSkip(dragged(skip?.drag ? skip : undefined, o.at(), t, o.end)),
    settle,
    cancel: () => {
      if (!skip) return;
      setSkip(undefined);
      // Playback went on under a drag; there is nothing to go back to.
      if (!skip.drag) o.cancel(skip.origin);
    },
    // Somewhere else was asked for meanwhile; the caller goes there.
    drop: () => setSkip(undefined),
  };
};
