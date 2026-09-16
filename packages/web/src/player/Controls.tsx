import { Volume1, Volume2, VolumeX } from "lucide-react";
import * as m from "motion/react-m";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Play is a triangle drawn as two quads so it morphs into the two bars of pause.
const PLAY = ["M6 4 L13 8.125 L13 15.875 L6 20 Z", "M13 8.125 L20 12 L20 12 L13 15.875 Z"];
const PAUSE = ["M6 4 L10 4 L10 20 L6 20 Z", "M14 4 L18 4 L18 20 L14 20 Z"];
const morph = { type: "spring", stiffness: 500, damping: 34 } as const;

export const PlayPause = ({ paused, from, className }: { paused: boolean; from?: boolean; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
    {[0, 1].map((i) => (
      <m.path
        key={i}
        initial={from === undefined ? false : { d: (from ? PLAY : PAUSE)[i] }}
        animate={{ d: (paused ? PLAY : PAUSE)[i] }}
        transition={morph}
      />
    ))}
  </svg>
);

// Speaker toggles mute; the slider slides out while hovered or focused.
export const Volume = ({
  volume,
  muted,
  onVolume,
  onMute,
  className,
}: {
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
  onMute: () => void;
  className?: string;
}) => {
  const level = muted ? 0 : volume;
  return (
    <div className="group/vol flex items-center">
      <Tip label={muted ? "Unmute" : "Mute"} keys={["m"]}>
        <Button
          size="icon-sm"
          variant="ghost"
          className={className}
          onClick={onMute}
          aria-label={muted ? "Unmute" : "Mute"}
        >
          {level === 0 ? (
            <VolumeX className="size-5" />
          ) : level < 0.5 ? (
            <Volume1 className="size-5" />
          ) : (
            <Volume2 className="size-5" />
          )}
        </Button>
      </Tip>
      <input
        type="range"
        min={0}
        max={1}
        step={0.02}
        value={level}
        aria-label="Volume"
        aria-valuetext={`${Math.round(level * 100)}%`}
        onChange={(e) => onVolume(Number(e.target.value))}
        onKeyDown={(e) => e.stopPropagation()}
        style={{ "--p": `${level * 100}%` }}
        className={cn(
          "slider w-0 opacity-0 transition-[width,opacity,margin] duration-200",
          "group-hover/vol:ml-1 group-hover/vol:w-20 group-hover/vol:opacity-100",
          "group-focus-within/vol:ml-1 group-focus-within/vol:w-20 group-focus-within/vol:opacity-100",
        )}
      />
    </div>
  );
};
