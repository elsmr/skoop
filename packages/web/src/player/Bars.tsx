import {
  ArrowLeft,
  AudioLines,
  Captions,
  ListVideo,
  Maximize,
  Minimize,
  PictureInPicture2,
  SkipForward,
  TvMinimal,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { Tip } from "@/shared/Shortcuts";
import { Art, IconButton, cn } from "@skoop/ui";
import { keysOf, type ShortcutId } from "@/keys";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import { ABOVE, CONTROL, PlayPause, TimeField, TitleInfo, TotalTime, Volume } from "@/player/Controls";
import type { PanelName } from "@/player/Panel";
import { Scrubber } from "@/player/Scrubber";
import { percent } from "@/shared/format";
import type { MediaItem } from "@skoop/contract";

// The shades only fade; what sits on them drifts and scales too, so no scaled
// edge shows. `away`: the pointer has been still while playing.
const FADE = "transition-opacity duration-(--duration-slow) ease-(--ease-out)";
const DRIFT = "transition-[translate,scale,opacity] duration-(--duration-slow) ease-(--ease-out)";
// A pointer's click is not the keyboard's: it leaves focus, and so the plain keys, where they were.
export const keepFocus = (e: React.MouseEvent) =>
  e.target instanceof Element && !e.target.closest("input") && e.preventDefault();

// Under the bars and the cues, so the lines stay as bright as they are set.
export const Shades = ({ top, bottom }: { top: boolean; bottom: boolean }) => (
  <div aria-hidden className="pointer-events-none absolute inset-0">
    <div
      className={cn(
        "absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-scrim/70 to-transparent",
        FADE,
        !top && "opacity-0",
      )}
    />
    <div
      className={cn(
        "absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-scrim/85 to-transparent",
        FADE,
        !bottom && "opacity-0",
      )}
    />
  </div>
);

// What plays, and the way out.
export const TopBar = ({
  away,
  casting,
  item,
  lastAired,
  title,
  label,
  keep,
  onWake,
  onClose,
}: {
  away: boolean;
  // The remote shows its own title.
  casting: boolean;
  item?: MediaItem;
  lastAired?: string;
  title: string;
  label?: string;
  // Closing carries on in the corner.
  keep: boolean;
  onWake: () => void;
  onClose: () => void;
}) => (
  <div
    data-zone="top"
    inert={away}
    onMouseDown={keepFocus}
    className={cn(
      "absolute inset-x-0 top-0 px-5 pt-4 macos:px-0 macos:pt-0 titlebar:px-0 titlebar:pt-0",
      FADE,
      away && "opacity-0",
    )}
  >
    <div
      data-tauri-drag-region="deep"
      className={cn(
        "flex origin-top items-start gap-3 macos:h-(--toolbar-h) macos:items-center macos:ps-(--toolbar-inset) macos:pe-4 titlebar:h-(--toolbar-h) titlebar:items-center titlebar:ps-3 titlebar:pe-(--toolbar-end)",
        DRIFT,
        away && "-translate-y-2 scale-98",
      )}
    >
      {casting ? (
        <div className="flex-1" />
      ) : (
        <TitleInfo item={item} lastAired={lastAired} title={title} label={label} onWake={onWake} />
      )}
      <Tip label={keep ? msg.close_keep_playing() : msg.close()} keys={keysOf("player.close")} side="bottom">
        {/* Beside the window's own close button a second X would be a trap: there it is the way back, on the left. */}
        <IconButton
          data-nav="close"
          className={cn(CONTROL, "titlebar:-order-1")}
          onClick={onClose}
          label={msg.close_player()}
        >
          <X className="size-5 titlebar:hidden" />
          <ArrowLeft className="hidden size-5 titlebar:block" />
        </IconButton>
      </Tip>
    </div>
  </div>
);

// A control that opens a panel, lit while it is open.
export const PanelButton = ({
  name,
  id,
  label,
  open,
  onOpen,
  children,
}: {
  name: PanelName;
  id: ShortcutId;
  label: string;
  open?: PanelName;
  onOpen: (p: PanelName) => void;
  children: ReactNode;
}) => {
  const on = open === name;
  const button = (
    <IconButton
      data-nav={name}
      aria-expanded={on}
      className={cn(CONTROL, on && "bg-scrim-foreground/12 text-scrim-foreground")}
      onClick={() => onOpen(name)}
      label={label}
    >
      {children}
    </IconButton>
  );
  // An open panel stands where the label would.
  return open ? (
    button
  ) : (
    <Tip above={ABOVE} label={label} keys={keysOf(id)}>
      {button}
    </Tip>
  );
};

// The subtitle button is underlined while a track is on.
export const SubtitlesIcon = ({ on }: { on: boolean }) => (
  <>
    <Captions className="size-5" />
    {on && <span aria-hidden className="absolute bottom-1 h-0.5 w-3.5 rounded-full bg-current" />}
  </>
);

// Later the longer it is paused. A few seconds either way is the clock's own
// jitter, which would flicker between two minutes.
const EndsAt = ({ left }: { left: number }) => {
  const [at, setAt] = useState(() => Date.now() + left * 1000);
  const read = useEffectEvent(() => {
    const now = Date.now() + left * 1000;
    if (Math.abs(now - at) > 5_000) setAt(now);
  });
  useEffect(() => {
    const t = setInterval(() => read(), 250);
    return () => clearInterval(t);
  }, []);
  return msg.ends_at({
    time: new Date(at).toLocaleTimeString(getLocale(), { hour: "numeric", minute: "2-digit" }),
  });
};

export type Upcoming = {
  seasonLeft: number;
  // `on`: the Cast device it goes to.
  play: (on?: string) => void;
  name: string;
  still?: string;
  // "Downloading, 42%", while it is.
  note?: string;
};

// The scrubber over the transport: play, next, volume, time; then episodes,
// audio, subtitles, the TVs, picture in picture and full screen. While a skip
// runs with the controls away, only the scrubber shows.
export const BottomBar = ({
  away,
  scrubbing,
  scrubber,
  time,
  duration,
  downloading,
  paused,
  onToggle,
  next,
  onNext,
  sound,
  onSeek,
  panel,
  onPanel,
  offers,
  subtitled,
  pip,
  full,
  onFullscreen,
}: {
  away: boolean;
  scrubbing: boolean;
  scrubber: React.ComponentProps<typeof Scrubber>;
  time: number;
  duration: number;
  // How much of the file is here, 0–1, while it is not all.
  downloading?: number;
  paused: boolean;
  onToggle: () => void;
  next?: Upcoming;
  onNext: () => void;
  sound: React.ComponentProps<typeof Volume>;
  onSeek: (t: number) => void;
  panel?: PanelName;
  onPanel: (p: PanelName) => void;
  offers: Record<"episodes" | "audio" | "subtitles" | "playOn", boolean>;
  subtitled: boolean;
  // Offered only where the browser can.
  pip?: () => void;
  full: boolean;
  onFullscreen: () => void;
}) => {
  const hidden = away && !scrubbing;
  const play = paused ? msg.play() : msg.pause();
  return (
    <div
      inert={hidden}
      onMouseDown={keepFocus}
      className={cn("absolute inset-x-0 bottom-0 px-5 pb-3.5", FADE, hidden && "opacity-0")}
    >
      <div className={cn("origin-bottom", DRIFT, hidden && "translate-y-2 scale-98")}>
        <Scrubber {...scrubber} />
        <div
          data-zone="controls"
          inert={away}
          className={cn("-mx-2 flex items-center gap-1 max-sm:gap-0", FADE, away && "opacity-0")}
        >
          <Tip above={ABOVE} label={play} keys={keysOf("player.play")}>
            <IconButton data-nav="play" className={CONTROL} onClick={onToggle} label={play}>
              <PlayPause paused={paused} className="size-5" />
            </IconButton>
          </Tip>
          {next && (
            <Tip
              above={ABOVE}
              label={
                <span className="flex items-center gap-2.5 py-0.5 text-left">
                  <Art src={next.still} radius="sm" className="w-20" />
                  <span className="text-muted-foreground">
                    {msg.next_episode()}
                    <span className="block max-w-56 truncate font-medium text-foreground">{next.name}</span>
                    {next.note}
                  </span>
                </span>
              }
              keys={keysOf("player.next")}
            >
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
          <Volume {...sound} />
          <span className="ml-1 flex items-center text-meta whitespace-nowrap tabular-nums">
            <TimeField time={time} onSeek={onSeek} />
            <TotalTime time={time} duration={duration} className="-ml-1 max-sm:hidden" />
          </span>
          <span className="ml-2 text-meta whitespace-nowrap text-scrim-foreground/70 tabular-nums max-sm:hidden">
            {downloading === undefined
              ? duration > 0 && <EndsAt left={Math.max(0, duration - time)} />
              : msg.downloading_percent({ percent: percent(downloading) })}
          </span>
          <span className="flex-1" />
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
          {offers.audio && (
            <PanelButton name="audio" id="player.audio" label={msg.audio()} open={panel} onOpen={onPanel}>
              <AudioLines className="size-5" />
            </PanelButton>
          )}
          {offers.subtitles && (
            <PanelButton name="subtitles" id="player.subtitles" label={msg.subtitles()} open={panel} onOpen={onPanel}>
              <SubtitlesIcon on={subtitled} />
            </PanelButton>
          )}
          {offers.playOn && (
            <PanelButton name="playOn" id="player.playOn" label={msg.play_on_menu()} open={panel} onOpen={onPanel}>
              <TvMinimal className="size-5" />
            </PanelButton>
          )}
          {pip && (
            <Tip above={ABOVE} label={msg.picture_in_picture()} keys={keysOf("player.pip")}>
              <IconButton
                data-nav="pip"
                className={cn(CONTROL, "max-sm:hidden")}
                onClick={pip}
                label={msg.picture_in_picture()}
              >
                <PictureInPicture2 className="size-5" />
              </IconButton>
            </Tip>
          )}
          <Tip above={ABOVE} label={full ? msg.exit_full_screen() : msg.full_screen()} keys={keysOf("player.full")}>
            <IconButton
              data-nav="full"
              className={CONTROL}
              onClick={onFullscreen}
              label={full ? msg.exit_full_screen() : msg.full_screen()}
            >
              {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
            </IconButton>
          </Tip>
        </div>
      </div>
    </div>
  );
};
