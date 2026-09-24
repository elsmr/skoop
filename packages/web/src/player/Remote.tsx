import { ChevronDown, Loader2, Monitor, RotateCcw } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import type { MediaFile } from "@/api";
import type { MediaItem } from "@skoop/contract";
import { Poster } from "@/components/Poster";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { Dots, PlayPause, Scrubber, TimeField } from "@/player/Controls";
import { clock } from "@/player/labels";
import { PlayOnMenu, SubtitleMenu } from "@/player/Menus";
import type { Cast } from "@/player/useCast";
import type { Remote as AirPlay } from "@/player/useRemote";
import type { useSubtitles } from "@/player/useSubtitles";
import type { Prefs } from "@/prefs";
import { m as msg } from "@/paraglide/messages";

// Skip icons drawn as a number in a circle-arrow, the way TV remotes label them.
const Skip = ({ by, onClick, className }: { by: number; onClick: () => void; className?: string }) => (
  <Tip label={by > 0 ? msg.forward_s({ s: by }) : msg.back_s({ s: -by })} keys={[by > 0 ? "l" : "j"]}>
    <Button
      size="icon"
      variant="ghost"
      className={className}
      onClick={onClick}
      aria-label={by > 0 ? msg.forward_seconds({ s: by }) : msg.back_seconds({ s: -by })}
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
    </Button>
  </Tip>
);

// The player as a remote while a TV shows the file: what is playing and
// where, the transport, subtitles, and the way back. The daemon's Cast
// bridge has no volume, so none is shown.
export const Remote = ({
  imdbId,
  file,
  item,
  title,
  label,
  cast,
  airplay,
  subs,
  prefs,
  onPrefs,
  time,
  duration,
  paused,
  scrubbing,
  onTime,
  onSeek,
  onSkip,
  onToggle,
  className,
}: {
  imdbId: string;
  file: MediaFile;
  item?: MediaItem;
  title: string;
  label?: string;
  cast: Cast;
  airplay: AirPlay;
  subs: ReturnType<typeof useSubtitles>;
  prefs: Prefs;
  onPrefs: (patch: Partial<Prefs>) => void;
  time: number;
  duration: number;
  paused: boolean;
  scrubbing: React.RefObject<boolean>;
  onTime: (t: number) => void;
  onSeek: (t: number) => void;
  onSkip: (by: number) => void;
  onToggle: () => void;
  className?: string;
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
    <div className="flex h-full flex-col items-center gap-8 overflow-y-auto px-6 py-16 animate-in fade-in-0 duration-300 [&>*]:shrink-0 justify-center-safe [@media(max-height:480px)]:gap-4 [@media(max-height:480px)]:py-6">
      <div className="w-36 sm:w-44 [@media(max-height:480px)]:hidden">
        <Poster imdbId={imdbId} title={title} src={item?.poster} className="shadow-2xl shadow-black/70" />
      </div>
      <div className="max-w-xl text-center">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight text-balance">{title}</h1>
        {label && (
          <p className="mt-1 text-white/70">
            <Dots text={label} />
          </p>
        )}
        {/* Where it plays is also where to change that. */}
        <div className="mt-3 flex justify-center">
          <PlayOnMenu
            cast={cast}
            remote={airplay}
            trigger={
              <button
                type="button"
                aria-label={msg.play_on_menu()}
                className="flex h-8 items-center gap-2 rounded-md px-3 text-sm text-white/60 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-1 focus-visible:ring-white/60"
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                <AnimatePresence mode="wait" initial={false}>
                  <m.span
                    key={status}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15, ease: "easeOut" }}
                    aria-live="polite"
                  >
                    {status}
                  </m.span>
                </AnimatePresence>
                <ChevronDown className="size-3.5 opacity-70" />
              </button>
            }
          />
        </div>
        {idle && cast.session?.reason && <p className="mt-1 text-sm text-white/50">{cast.session.reason}</p>}
      </div>
      <div className="w-full max-w-xl space-y-3">
        <Scrubber
          imdbId={imdbId}
          file={file}
          time={time}
          duration={duration}
          scrubbing={scrubbing}
          onChange={onTime}
          onSeek={onSeek}
        />
        <div className="flex items-center justify-between text-xs tabular-nums text-white/70">
          <TimeField time={time} onSeek={onSeek} />
          <span className="text-white/50">{clock(duration)}</span>
        </div>
        {idle ? (
          <div className="flex justify-center gap-2 pt-2">
            {tv && (
              <Button variant="secondary" size="sm" onClick={() => cast.start(tv.id)}>
                <RotateCcw className="size-4" /> {msg.play_again_on({ name: tv.name })}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={cast.dismiss}>
              <Monitor className="size-4" /> {msg.play_here()}
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-4 pt-2">
            <Skip by={-10} onClick={() => onSkip(-10)} className={className} />
            <Tip label={paused ? msg.play() : msg.pause()} keys={["Space", "k"]}>
              <Button
                size="icon"
                variant="ghost"
                className={className}
                onClick={onToggle}
                aria-label={paused ? msg.play() : msg.pause()}
              >
                <PlayPause paused={paused} className="size-9" />
              </Button>
            </Tip>
            <Skip by={10} onClick={() => onSkip(10)} className={className} />
          </div>
        )}
        {file.subtitles.length > 0 && (
          <div className="flex justify-center pt-2">
            <SubtitleMenu
              file={file}
              subs={subs}
              prefs={prefs}
              onPrefs={onPrefs}
              tv={cast.session && cast.device ? { device: cast.device, set: cast.subtitles } : undefined}
              className={className}
            />
          </div>
        )}
      </div>
    </div>
  );
};
