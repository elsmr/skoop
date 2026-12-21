import { Play, SkipForward } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { Tip } from "@/shared/Shortcuts";
import { Button, cn } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import type { Skip } from "@skoop/contract";

export const introAt = (skips: readonly Skip[], t: number) =>
  skips.find((s) => s.kind === "intro" && s.end !== undefined && t >= s.start && t < s.end - 1);
export const creditsAt = (skips: readonly Skip[], t: number) =>
  skips.find((s) => s.kind === "credits" && t >= s.start && (s.end === undefined || t < s.end));

export const SkipIntro = ({ onSkip, className }: { onSkip: () => void; className?: string }) => (
  <Tip label={msg.skip_intro()} keys={["s"]} side="top">
    <Button
      size="sm"
      variant="glass"
      onClick={onSkip}
      className={cn("animate-in fade-in-0 slide-in-from-bottom-2", className)}
    >
      <SkipForward className="size-4" /> {msg.skip_intro()}
    </Button>
  </Tip>
);

// The clock counts whole seconds; the fill glides across each one.
const TICK = 1000;

// Netflix's pair in the credits: Next episode fills as its clock runs, which
// only runs while playing, so pausing holds it; `seconds` undefined is a plain
// offer with no clock (credits the daemon is not sure of). It takes focus, so
// Enter plays and Escape dismisses. How many are left in the season shows only
// once that is few.
export const NextUp = ({
  seasonLeft,
  seconds,
  paused,
  dismiss,
  onPlay,
  onCancel,
  className,
}: {
  seasonLeft: number;
  seconds?: number;
  paused: boolean;
  dismiss: string;
  onPlay: () => void;
  onCancel: () => void;
  className?: string;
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
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
      className={cn("flex flex-col items-start gap-1.5 animate-in fade-in-0 slide-in-from-bottom-2", className)}
    >
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          autoFocus
          onClick={onPlay}
          className="relative overflow-hidden border border-scrim-foreground/10 bg-scrim-foreground/20 text-scrim-foreground glass-sm hover:bg-scrim-foreground/30"
        >
          {fill !== undefined && (
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 bg-scrim-foreground/20 transition-[width] ease-linear"
              style={{ width: `${Math.min(1, fill) * 100}%`, transitionDuration: `${TICK}ms` }}
            />
          )}
          <Play className="relative size-4 fill-current" /> <span className="relative">{msg.next_episode()}</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onCancel}
          className="h-7 px-2 text-meta text-scrim-foreground/60 hover:bg-scrim-foreground/10 hover:text-scrim-foreground"
        >
          {dismiss}
        </Button>
      </div>
      {seasonLeft > 0 && seasonLeft <= 3 && (
        <div className="pl-0.5 text-2xs text-scrim-foreground/60 [text-shadow:var(--text-shadow-art)]">
          {msg.n_left_in_season({ count: seasonLeft })}
        </div>
      )}
    </div>
  );
};
