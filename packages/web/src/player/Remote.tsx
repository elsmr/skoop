import { ChevronDown, ListVideo, Monitor, RotateCcw, SkipForward } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import type { MediaItem } from "@skoop/contract";
import { Poster } from "@/shared/Poster";
import { Tip } from "@/shared/Shortcuts";
import { Button, IconButton, DUR, EASE, Spinner } from "@skoop/ui";
import { keysOf } from "@/keys";
import { keepFocus, PanelButton, SubtitlesIcon, type Upcoming } from "@/player/Bars";
import { CONTROL, Dots, PlayPause, TimeField, TotalTime } from "@/player/Controls";
import type { PanelName } from "@/player/Panel";
import { Scrubber } from "@/player/Scrubber";
import type { Cast } from "@/player/useCast";
import { m as msg } from "@/paraglide/messages";

// Skip icons drawn as a number in a circle-arrow, the way TV remotes label them.
const Skip = ({ by, onClick }: { by: number; onClick: () => void }) => (
  <Tip label={by > 0 ? msg.forward_s({ s: by }) : msg.back_s({ s: -by })} keys={[by > 0 ? "l" : "j"]}>
    <IconButton
      className={CONTROL}
      onClick={onClick}
      label={by > 0 ? msg.forward_seconds({ s: by }) : msg.back_seconds({ s: -by })}
    >
      <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden>
        <path
          d={by > 0 ? "M20 12a8 8 0 1 1-2.6-5.9" : "M4 12a8 8 0 1 0 2.6-5.9"}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d={by > 0 ? "M17 3v4h-4" : "M7 3v4h4"} strokeLinecap="round" strokeLinejoin="round" />
        <text x="12" y="15" textAnchor="middle" fontSize="8" fontWeight="600" fill="currentColor" stroke="none">
          {Math.abs(by)}
        </text>
      </svg>
    </IconButton>
  </Tip>
);

// The player as a remote while a TV shows the file: what is playing and
// where, the transport, subtitles, and the way back. The daemon's Cast
// bridge has no volume, so none is shown.
export const Remote = ({
  imdbId,
  item,
  title,
  label,
  cast,
  scrubber,
  time,
  duration,
  paused,
  onSeek,
  onSkip,
  onToggle,
  next,
  onNext,
  panel,
  onPanel,
  offers,
  subtitled,
}: {
  imdbId: string;
  item?: MediaItem;
  title: string;
  label?: string;
  cast: Cast;
  scrubber: React.ComponentProps<typeof Scrubber>;
  time: number;
  duration: number;
  paused: boolean;
  onSeek: (t: number) => void;
  onSkip: (by: number) => void;
  onToggle: () => void;
  next?: Upcoming;
  onNext: () => void;
  panel?: PanelName;
  onPanel: (p: PanelName) => void;
  offers: Record<"episodes" | "subtitles", boolean>;
  subtitled: boolean;
}) => {
  const tv = cast.device ?? cast.starting;
  const name = tv?.name ?? msg.tv();
  const idle = cast.phase === "idle";
  const busy = cast.phase === "connecting" || cast.phase === "buffering";
  const status = {
    connecting: msg.connecting_to({ name }),
    buffering: msg.loading_on({ name }),
    playing: msg.playing_on({ name }),
    paused: msg.paused_on({ name }),
    idle: msg.stopped_on({ name }),
  }[cast.phase];
  return (
    // A phone on its side has no room for the poster; the rest fits without scrolling.
    <div
      data-zone="controls"
      onMouseDown={keepFocus}
      className="flex h-full flex-col items-center gap-8 overflow-y-auto px-6 py-16 animate-in fade-in-0 duration-(--duration-slow) [&>*]:shrink-0 justify-center-safe [@media(max-height:480px)]:gap-4 [@media(max-height:480px)]:py-6"
    >
      <div className="w-36 sm:w-44 [@media(max-height:480px)]:hidden">
        <Poster imdbId={imdbId} title={title} src={item?.poster} className="shadow-float shadow-scrim/70" />
      </div>
      <div className="max-w-144 text-center">
        <h1 className="text-display-sm leading-tight font-semibold text-balance">{title}</h1>
        {label && (
          <p className="mt-1 text-scrim-foreground/70">
            <Dots text={label} />
          </p>
        )}
        {/* Where it plays is also where to change that. */}
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            data-nav="playOn"
            aria-label={msg.play_on_menu()}
            aria-expanded={panel === "playOn"}
            onClick={() => onPanel("playOn")}
            className="flex h-8 items-center gap-2 rounded-md px-3 text-meta text-scrim-foreground/60 outline-none hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:ring-1 focus-visible:ring-scrim-foreground/60"
          >
            {busy && <Spinner />}
            <AnimatePresence mode="wait" initial={false}>
              <m.span
                key={status}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: DUR.fast, ease: EASE.out }}
                aria-live="polite"
              >
                {status}
              </m.span>
            </AnimatePresence>
            <ChevronDown className="size-3.5 opacity-70" />
          </button>
        </div>
        {idle && cast.session?.reason && (
          <p className="mt-1 text-meta text-scrim-foreground/50">{cast.session.reason}</p>
        )}
      </div>
      <div className="w-full max-w-144 space-y-3">
        <Scrubber {...scrubber} />
        <div className="flex items-center justify-between text-meta tabular-nums text-scrim-foreground/70">
          <TimeField time={time} onSeek={onSeek} />
          <TotalTime apart time={time} duration={duration} />
        </div>
        {idle ? (
          <div className="flex justify-center gap-2 pt-2">
            {tv && (
              <Button data-nav="play" variant="secondary" size="sm" onClick={() => cast.start(tv.id)}>
                <RotateCcw className="size-4" /> {msg.play_again_on({ name: tv.name })}
              </Button>
            )}
            <Button data-nav="play" variant="secondary" size="sm" onClick={cast.dismiss}>
              <Monitor className="size-4" /> {msg.play_here()}
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-4 pt-2">
            <Skip by={-10} onClick={() => onSkip(-10)} />
            <Tip label={paused ? msg.play() : msg.pause()} keys={keysOf("player.play")}>
              <IconButton
                data-nav="play"
                className={CONTROL}
                onClick={onToggle}
                label={paused ? msg.play() : msg.pause()}
              >
                <PlayPause paused={paused} className="size-9" />
              </IconButton>
            </Tip>
            <Skip by={10} onClick={() => onSkip(10)} />
          </div>
        )}
        <div className="flex justify-center gap-1 pt-2">
          {next && (
            <Tip label={msg.next_episode_named({ name: next.name })} keys={keysOf("player.next")}>
              <IconButton
                data-nav="next"
                className={CONTROL}
                onClick={onNext}
                label={msg.next_episode_named({ name: next.name })}
              >
                <SkipForward className="size-5 fill-current" />
              </IconButton>
            </Tip>
          )}
          {offers.episodes && (
            <PanelButton
              name="episodes"
              id="player.episodes"
              label={msg.title_episodes()}
              open={panel}
              onOpen={onPanel}
            >
              <ListVideo className="size-5" />
            </PanelButton>
          )}
          {offers.subtitles && (
            <PanelButton name="subtitles" id="player.subtitles" label={msg.subtitles()} open={panel} onOpen={onPanel}>
              <SubtitlesIcon on={subtitled} />
            </PanelButton>
          )}
        </div>
      </div>
    </div>
  );
};
