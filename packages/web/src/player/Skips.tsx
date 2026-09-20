import { Play, SkipForward } from "lucide-react";
import { useEffect, useState } from "react";
import type { Skip } from "@/api";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { m as msg } from "@/paraglide/messages";

export const introAt = (skips: readonly Skip[], t: number) =>
  skips.find((s) => s.kind === "intro" && s.end !== undefined && t >= s.start && t < s.end - 1);
export const creditsAt = (skips: readonly Skip[], t: number) =>
  skips.find((s) => s.kind === "credits" && t >= s.start && (s.end === undefined || t < s.end));

const glass = "border border-white/10 bg-black/40 glass";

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

// The card in the credits: what plays next, and in how long. The clock only
// runs while playing, so pausing holds it; `seconds` undefined is a plain
// offer with no clock (credits the daemon is not sure of).
export const NextUp = ({
  title,
  seconds,
  paused,
  onPlay,
  onCancel,
  className,
}: {
  title: string;
  seconds?: number;
  paused: boolean;
  onPlay: () => void;
  onCancel: () => void;
  className?: string;
}) => {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left === undefined || paused) return;
    if (left <= 0) return onPlay();
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left, paused]);
  return (
    <div
      role="dialog"
      aria-label={msg.next_episode()}
      className={cn(
        "flex items-center gap-3 rounded-lg p-3 text-white animate-in fade-in-0 slide-in-from-bottom-2",
        glass,
        className,
      )}
    >
      <div className="min-w-0">
        <div className="text-[11px] font-medium tracking-[0.18em] text-white/50 uppercase">
          {left === undefined ? msg.next() : msg.next_in({ s: left })}
        </div>
        <div className="truncate text-sm font-medium">{title}</div>
      </div>
      <Button size="sm" onClick={onPlay} className="shrink-0">
        <Play className="size-4 fill-current" /> {msg.play()}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={onCancel}
        className="shrink-0 text-white/70 hover:bg-white/15 hover:text-white"
      >
        {msg.cancel()}
      </Button>
    </div>
  );
};
