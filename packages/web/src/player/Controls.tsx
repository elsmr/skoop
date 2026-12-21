import { Volume1, Volume2, VolumeX } from "lucide-react";
import * as m from "motion/react-m";
import { HoverCard, HoverCardContent, HoverCardTrigger, IconButton, cn, snappy } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { Fragment, useState } from "react";
import type { MediaItem, MediaFile } from "@skoop/contract";
import { Ratings } from "@/shared/Marks";
import { Poster } from "@/shared/Poster";
import { Tip } from "@/shared/Shortcuts";
import { percent, runtime, years } from "@/shared/format";
import { language } from "@/shared/languages";
import { unclock } from "@skoop/subtitles";
import { clock } from "@/player/labels";
import { Preview } from "@/player/Preview";

// Play is a triangle drawn as two quads so it morphs into the two bars of pause.
const PLAY = ["M6 4 L13 8.125 L13 15.875 L6 20 Z", "M13 8.125 L20 12 L20 12 L13 15.875 Z"];
const PAUSE = ["M6 4 L10 4 L10 20 L6 20 Z", "M14 4 L18 4 L18 20 L14 20 Z"];
const morph = snappy();

// The picture is the subject: chrome over it sits back until pointed at.
export const CONTROL =
  "text-scrim-foreground/70 hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:text-scrim-foreground";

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
        className={cn(
          "rounded-sm px-1 outline-none hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:ring-1 focus-visible:ring-scrim-foreground/60",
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
  const heading = <div className="truncate font-medium">{title}</div>;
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
      <Tip label={muted ? msg.unmute() : msg.mute()} keys={["m"]}>
        <IconButton size="sm" className={className} onClick={onMute} label={muted ? msg.unmute() : msg.mute()}>
          {level === 0 ? (
            <VolumeX className="size-5" />
          ) : level < 0.5 ? (
            <Volume1 className="size-5" />
          ) : (
            <Volume2 className="size-5" />
          )}
        </IconButton>
      </Tip>
      <input
        type="range"
        min={0}
        max={1}
        step={0.02}
        value={level}
        aria-label={msg.volume()}
        aria-valuetext={percent(level)}
        onChange={(e) => onVolume(Number(e.target.value))}
        onKeyDown={(e) => e.stopPropagation()}
        style={{ "--p": `${level * 100}%` }}
        className={cn(
          "slider w-0 opacity-0 transition-[width,opacity,margin] duration-(--duration-base)",
          "group-hover/vol:ml-1 group-hover/vol:w-20 group-hover/vol:opacity-100",
          "group-focus-within/vol:ml-1 group-focus-within/vol:w-20 group-focus-within/vol:opacity-100",
        )}
      />
    </div>
  );
};

// The position slider with the trickplay preview above it. `onScrub` hears
// the thumb held and let go, so the clock does not move under it and
// pointerup seeks to where the thumb was left.
export const Scrubber = ({
  imdbId,
  file,
  time,
  buffered = 0,
  available,
  duration,
  onScrub,
  onChange,
  onSeek,
}: {
  imdbId: string;
  file: MediaFile;
  time: number;
  buffered?: number;
  // Seconds of a file still downloading that can be played: a seek stops
  // there, and the track past it is hatched. Undefined for a whole file.
  available?: number;
  duration: number;
  onScrub: (on: boolean) => void;
  onChange: (t: number) => void;
  onSeek: (t: number) => void;
}) => {
  const [hover, setHover] = useState<{ at: number; x: number } | undefined>(undefined);
  const pct = (t: number) => `${duration ? (Math.min(t, duration) / duration) * 100 : 0}%`;
  return (
    <div
      className="group relative"
      style={{ "--p": pct(time), "--b": pct(buffered), "--a": pct(available ?? duration) }}
    >
      {hover && file.trickplay && duration > 0 && <Preview imdbId={imdbId} file={file} at={hover.at} x={hover.x} />}
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={1}
        value={Math.min(time, duration || time)}
        aria-label={msg.position()}
        aria-valuetext={
          available === undefined
            ? msg.time_of_duration({ time: clock(time), duration: clock(duration) })
            : msg.time_of_duration_downloaded({ time: clock(time), duration: clock(duration), front: clock(available) })
        }
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = Math.min(Math.max(e.clientX - r.left, 0), r.width);
          setHover({ at: (x / r.width) * duration, x });
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerDown={() => onScrub(true)}
        onPointerUp={(e) => {
          onScrub(false);
          onSeek(Number(e.currentTarget.value));
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          onScrub(true);
        }}
        onKeyUp={(e) => {
          onScrub(false);
          if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) onSeek(Number(e.currentTarget.value));
        }}
        className="slider scrubber bare block w-full"
      />
      {available !== undefined && available < duration && (
        <div
          aria-hidden
          className="scrubber-pending pointer-events-none absolute top-1/2 right-0 left-(--a) -translate-y-1/2"
        />
      )}
      {hover && (
        <div
          aria-hidden
          className="pointer-events-none absolute top-1/2 h-1.5 w-0.5 -translate-1/2 bg-scrim-foreground/70"
          style={{ left: hover.x }}
        />
      )}
      {hover && available !== undefined && hover.at > available && (
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-full mb-2 -translate-x-1/2 rounded-sm bg-scrim/80 px-2 py-1 text-meta whitespace-nowrap text-scrim-foreground"
          style={{ left: hover.x }}
        >
          {msg.not_downloaded_yet()}
        </div>
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-(--p) size-3.5 -translate-1/2 scale-0 rounded-full bg-scrim-foreground shadow-knob transition-transform duration-(--duration-fast) group-hover:scale-100 group-focus-within:scale-100"
      />
    </div>
  );
};
