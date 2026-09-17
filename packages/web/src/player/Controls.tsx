import { Volume1, Volume2, VolumeX } from "lucide-react";
import * as m from "motion/react-m";
import { HoverCard } from "radix-ui";
import { useState } from "react";
import type { MediaItem } from "@skoop/api";
import { Ratings } from "@/components/Marks";
import { Poster } from "@/components/Poster";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { runtime } from "@/model";
import { unclock } from "@skoop/subtitles";
import { clock } from "@/player/labels";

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

// The position, as a clock that turns into a field when clicked: Enter
// seeks to what was typed, Escape or leaving puts the clock back.
export const TimeField = ({
  time,
  onSeek,
  className,
}: {
  time: number;
  onSeek: (t: number) => void;
  className?: string;
}) => {
  const [draft, setDraft] = useState<string | undefined>(undefined);
  if (draft === undefined)
    return (
      <button
        type="button"
        onClick={() => setDraft(clock(time))}
        aria-label={`Position ${clock(time)}, click to jump to a time`}
        className={cn(
          "rounded px-1 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-1 focus-visible:ring-white/60",
          className,
        )}
      >
        {clock(time)}
      </button>
    );
  const at = unclock(draft);
  return (
    <input
      autoFocus
      value={draft}
      size={Math.max(draft.length, 4)}
      inputMode="numeric"
      aria-label="Jump to time"
      aria-invalid={at === undefined}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => setDraft(undefined)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && at !== undefined) {
          onSeek(at);
          setDraft(undefined);
        }
        if (e.key === "Escape") setDraft(undefined);
      }}
      className={cn(
        "rounded bg-white/10 px-1 text-white outline-none ring-1 ring-white/40 focus:ring-white/70",
        at === undefined && "ring-destructive focus:ring-destructive",
        className,
      )}
    />
  );
};

// The title in the top bar; hovering or focusing it shows what is playing.
// `onWake` keeps the chrome from fading while the pointer is on the card,
// which is portalled out of the player and so misses its mouse handlers.
export const TitleInfo = ({
  item,
  title,
  label,
  onWake,
}: {
  item?: MediaItem;
  title: string;
  label?: string;
  onWake: () => void;
}) => {
  const heading = (
    <div className="min-w-0 flex-1">
      <div className="truncate font-medium">{title}</div>
      {label && <div className="truncate text-sm text-white/70">{label}</div>}
    </div>
  );
  if (!item) return heading;
  const facts = [
    item.kind === "show" ? "Show" : "Movie",
    runtime(item.runtimeMin),
    item.genres?.slice(0, 3).join(", "),
  ].filter(Boolean);
  return (
    <HoverCard.Root openDelay={300} closeDelay={150}>
      <HoverCard.Trigger asChild>
        <div
          tabIndex={0}
          className="min-w-0 flex-1 cursor-default rounded-md outline-none focus-visible:ring-1 focus-visible:ring-white/60"
        >
          {heading}
        </div>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          onMouseMove={onWake}
          className="dark z-50 w-80 origin-(--radix-hover-card-content-transform-origin) rounded-lg border bg-popover/65 p-4 text-popover-foreground shadow-lg glass animate-in fade-in-0 zoom-in-95 slide-in-from-top-2 duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
        >
          <div className="flex gap-4">
            <div className="w-24 shrink-0">
              <Poster imdbId={item.imdbId} title={item.title} src={item.poster} className="shadow-lg shadow-black/40" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="leading-tight font-semibold">
                {item.title} {item.year && <span className="font-normal text-muted-foreground">({item.year})</span>}
              </div>
              {facts.length > 0 && <div className="mt-1 text-xs text-muted-foreground">{facts.join(" · ")}</div>}
              <Ratings item={item} className="mt-2.5" />
            </div>
          </div>
          {item.overview && <p className="mt-3 line-clamp-5 text-sm text-muted-foreground">{item.overview}</p>}
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
};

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
