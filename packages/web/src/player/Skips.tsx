import { FastForward, Play } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { keyLabels, keysOf, type ShortcutId } from "@/keys";
import { Button, cn, KbdCombo } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import type { Skip } from "@skoop/contract";

export const introAt = (skips: readonly Skip[], t: number) =>
  skips.find((s) => s.kind === "intro" && s.end !== undefined && t >= s.start && t < s.end - 1);
export const creditsAt = (skips: readonly Skip[], t: number) =>
  skips.find((s) => s.kind === "credits" && t >= s.start && (s.end === undefined || t < s.end));

// The key that does what the chip does, on the chip.
const Key = ({ id }: { id: ShortcutId }) =>
  keysOf(id).map((k) => (
    <KbdCombo key={k} keys={keyLabels(k)} className="relative *:bg-scrim-foreground/12 *:text-scrim-foreground" />
  ));
const CHIP =
  "rounded-md border border-scrim-foreground/12 bg-scrim/55 text-scrim-foreground glass-sm hover:bg-scrim/75 hover:text-scrim-foreground";

export const SkipIntro = ({ onSkip }: { onSkip: () => void }) => (
  <Button
    data-nav="chip"
    variant="glass"
    onClick={onSkip}
    className={cn(CHIP, "animate-in fade-in-0 slide-in-from-bottom-2")}
  >
    <FastForward className="size-4 fill-current" /> {msg.skip_intro()} <Key id="player.intro" />
  </Button>
);

// The clock counts whole seconds; the fill glides across each one.
const TICK = 1000;

// Netflix's pair in the credits: Next episode fills as its clock runs, which
// only runs while playing, so pausing holds it; `seconds` undefined is a plain
// offer with no clock (credits the daemon is not sure of). Neither takes focus:
// each shows its key. How many are left in the season shows only once that is few.
export const NextUp = ({
  seasonLeft,
  seconds,
  paused,
  dismiss,
  onPlay,
  onCancel,
}: {
  seasonLeft: number;
  seconds?: number;
  paused: boolean;
  dismiss: string;
  onPlay: () => void;
  onCancel: () => void;
}) => {
  const [left, setLeft] = useState(seconds);
  const onZero = useEffectEvent(onPlay);
  useEffect(() => {
    if (left === undefined || paused) return;
    if (left <= 0) return onZero();
    const t = setTimeout(() => setLeft(left - 1), TICK);
    return () => clearTimeout(t);
  }, [left, paused]);
  // Aimed at the next tick while running, so the fill is full when the clock reaches zero.
  const fill = seconds === undefined || left === undefined ? undefined : (seconds - left + (paused ? 0 : 1)) / seconds;
  return (
    <div
      role="group"
      aria-label={msg.next_episode()}
      className="flex flex-col items-end gap-1.5 animate-in fade-in-0 slide-in-from-bottom-2"
    >
      <div className="flex items-center gap-2">
        <Button variant="glass" onClick={onCancel} className={cn(CHIP, "border-transparent")}>
          {dismiss} <Key id="player.close" />
        </Button>
        <Button
          data-nav="chip"
          variant="glass"
          onClick={onPlay}
          className={cn(CHIP, "relative overflow-hidden pointer-coarse:after:hidden")}
        >
          {fill !== undefined && (
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 bg-scrim-foreground/25 transition-[width] ease-linear"
              style={{ width: `${Math.min(1, fill) * 100}%`, transitionDuration: `${TICK}ms` }}
            />
          )}
          <Play className="relative size-4 fill-current" /> <span className="relative">{msg.next_episode()}</span>
          <Key id="player.next" />
        </Button>
      </div>
      {seasonLeft > 0 && seasonLeft <= 3 && (
        <div className="pr-0.5 text-2xs text-scrim-foreground/60 [text-shadow:var(--text-shadow-art)]">
          {msg.n_left_in_season({ count: seasonLeft })}
        </div>
      )}
    </div>
  );
};
