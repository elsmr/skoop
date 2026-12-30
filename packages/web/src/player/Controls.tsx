import { Volume1, Volume2, VolumeX } from "lucide-react";
import * as m from "motion/react-m";
import { HoverCard, HoverCardContent, HoverCardTrigger, IconButton, KbdCombo, cn, snappy } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { Fragment, useState } from "react";
import type { MediaItem } from "@skoop/contract";
import { Ratings } from "@/shared/Marks";
import { Poster } from "@/shared/Poster";
import { Tip } from "@/shared/Shortcuts";
import { runtime, years } from "@/shared/format";
import { language } from "@/shared/languages";
import { unclock } from "@skoop/subtitles";
import { clock } from "@/player/labels";
import { useCarry } from "@/player/carry";
import { keyLabels, keysOf } from "@/keys";

// Play is a triangle drawn as two quads so it morphs into the two bars of pause.
const PLAY = ["M6 4 L13 8.125 L13 15.875 L6 20 Z", "M13 8.125 L20 12 L20 12 L13 15.875 Z"];
const PAUSE = ["M6 4 L10 4 L10 20 L6 20 Z", "M14 4 L18 4 L18 20 L14 20 Z"];
const morph = snappy();

// The picture is the subject: chrome over it sits back until pointed at.
export const CONTROL =
  "text-scrim-foreground/70 hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:text-scrim-foreground";

// Clear of the progress bar, which the row's labels would otherwise cover.
export const ABOVE = 26;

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

// Every "·" as a faint bullet, as the TV app draws it: on video the middle dot all but vanishes.
export const Dots = ({ text }: { text: string }) => (
  <>
    {text.split("·").map((part, i) => (
      <Fragment key={i}>
        {i > 0 && <span className="text-scrim-foreground/35">•</span>}
        {part}
      </Fragment>
    ))}
  </>
);

const TIME =
  "rounded-sm px-1 outline-none hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:ring-2 focus-visible:ring-scrim-foreground/85";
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
        aria-label={msg.position_click_to_jump({ time: clock(time) })}
        className={cn(TIME, className)}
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
      aria-label={msg.jump_to_time()}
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
        "rounded-sm bg-scrim-foreground/10 px-1 text-scrim-foreground outline-none ring-1 ring-scrim-foreground/40 focus:ring-scrim-foreground/70",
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
  lastAired,
  title,
  label,
  onWake,
}: {
  item?: MediaItem;
  lastAired?: string;
  title: string;
  label?: string;
  onWake: () => void;
}) => {
  const heading = <h1 className="truncate text-title leading-snug font-semibold">{title}</h1>;
  const meta =
    item &&
    [
      item.kind === "series" ? msg.series() : msg.movie(),
      years(item, lastAired),
      runtime(item.runtimeMin),
      language(item.language),
    ].filter(Boolean);
  return (
    <div className="min-w-0 flex-1">
      {item ? (
        <HoverCard openDelay={300} closeDelay={150}>
          <HoverCardTrigger asChild>
            <div
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable so keyboard users can open the hover card
              tabIndex={0}
              className="max-w-full w-fit cursor-default rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-scrim-foreground/60"
            >
              {heading}
            </div>
          </HoverCardTrigger>
          <HoverCardContent
            side="bottom"
            align="start"
            sideOffset={10}
            collisionPadding={12}
            onMouseMove={onWake}
            className="dark flex w-104 gap-5 overflow-hidden rounded-xl border border-scrim-foreground/10 bg-scrim/55 p-5 text-scrim-foreground shadow-float shadow-scrim/50 glass slide-in-from-top-2 duration-(--duration-base) data-[state=open]:zoom-in-95"
          >
            <div className="w-28 shrink-0">
              <Poster
                imdbId={item.imdbId}
                title={item.title}
                src={item.poster}
                className="shadow-float shadow-scrim/60 ring-1 ring-scrim-foreground/10"
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              {meta && meta.length > 0 && (
                <div className="text-2xs font-medium tracking-eyebrow text-scrim-foreground/50 uppercase">
                  {meta.join(" · ")}
                </div>
              )}
              <div className="mt-1.5 text-title leading-tight font-semibold text-balance">{item.title}</div>
              {item.genres && item.genres.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {item.genres.slice(0, 4).map((g) => (
                    <span
                      key={g}
                      className="rounded-full border border-scrim-foreground/15 px-2 py-0.5 text-2xs text-scrim-foreground/70"
                    >
                      {g}
                    </span>
                  ))}
                </div>
              )}
              <Ratings item={item} className="mt-auto pt-4" />
            </div>
          </HoverCardContent>
        </HoverCard>
      ) : (
        heading
      )}
      {label && (
        <div className="truncate text-meta text-scrim-foreground/70">
          <Dots text={label} />
        </div>
      )}
    </div>
  );
};

// Press for what is left, and again for the whole.
export const TotalTime = ({
  time,
  duration,
  apart = false,
  className,
}: {
  time: number;
  duration: number;
  // Not right after the time, so nothing divides them.
  apart?: boolean;
  className?: string;
}) => {
  const left = useCarry((c) => c.left);
  const label = left ? msg.show_total_time() : msg.show_time_left();
  const shown = left ? `−${clock(Math.max(0, duration - time))}` : clock(duration);
  return (
    <Tip above={ABOVE} label={label} keys={keysOf("player.left")}>
      <button
        type="button"
        // The time is what it shows, so a voice can press it by that (WCAG 2.5.3). Not the
        // time left: a name that changes every second would be read out every second.
        aria-label={left ? label : `${shown}, ${label}`}
        onClick={() => useCarry.setState({ left: !left })}
        className={cn(TIME, "text-scrim-foreground/70", !left && !apart && "before:content-['/_']", className)}
      >
        {shown}
      </button>
    </Tip>
  );
};

// Speaker toggles mute; the level slides out while it is pointed at, focused
// or changed by key. The slider is the pointer's: on the button up and down
// change the level (Player onKey), so it is no stop of its own.
export const Volume = ({
  volume,
  muted,
  open,
  onVolume,
  onMute,
}: {
  volume: number;
  muted: boolean;
  open: boolean;
  onVolume: (v: number) => void;
  onMute: () => void;
}) => {
  const level = muted ? 0 : volume;
  const label = muted ? msg.unmute() : msg.mute();
  const to = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onVolume((e.clientX - r.left) / r.width);
  };
  return (
    <span className="group/vol flex items-center max-sm:hidden" data-open={open ? "" : undefined}>
      <Tip
        above={ABOVE}
        label={
          <>
            {label}
            <KbdCombo keys={keysOf("player.mute").flatMap(keyLabels)} />
            {msg.volume()}
          </>
        }
        keys={keysOf("player.volume")}
      >
        <IconButton data-nav="volume" className={CONTROL} onClick={onMute} label={label}>
          {level === 0 ? (
            <VolumeX className="size-5" />
          ) : level < 0.5 ? (
            <Volume1 className="size-5" />
          ) : (
            <Volume2 className="size-5" />
          )}
        </IconButton>
      </Tip>
      <span
        role="slider"
        tabIndex={-1}
        aria-label={msg.volume()}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(level * 100)}
        style={{ "--level": `${level * 100}%` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          to(e);
        }}
        onPointerMove={(e) => e.buttons & 1 && to(e)}
        className={cn(
          "relative h-9 w-0 cursor-pointer touch-none opacity-0 transition-[width,opacity,margin] duration-(--duration-base) ease-(--ease-out)",
          "group-hover/vol:mr-2.5 group-hover/vol:ml-2 group-hover/vol:w-22 group-hover/vol:opacity-100",
          "group-has-focus-visible/vol:mr-2.5 group-has-focus-visible/vol:ml-2 group-has-focus-visible/vol:w-22 group-has-focus-visible/vol:opacity-100",
          "group-data-open/vol:mr-2.5 group-data-open/vol:ml-2 group-data-open/vol:w-22 group-data-open/vol:opacity-100",
        )}
      >
        <span className="volume-track absolute inset-x-0 top-1/2 h-(--progress-h) -translate-y-1/2 rounded-full" />
        <span className="absolute top-1/2 left-(--level) size-3.5 -translate-1/2 rounded-full bg-scrim-foreground" />
      </span>
    </span>
  );
};
