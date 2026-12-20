import { Maximize, Minimize, Minimize2, PictureInPicture2, X } from "lucide-react";
import { Tip } from "@/shared/Shortcuts";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";
import { CONTROL, PlayPause, Scrubber, TimeField, TitleInfo, Volume } from "@/player/Controls";
import { clock } from "@/player/labels";
import { AudioMenu, PlayOnMenu } from "@/player/Menus";
import { SubtitleMenu } from "@/player/SubtitleMenu";
import type { Cast } from "@/player/useCast";
import type { Remote as AirPlay } from "@/player/useRemote";
import type { useSubtitles } from "@/player/useSubtitles";
import type { MediaItem, MediaFile } from "@skoop/contract";

// The gradients only fade; what sits on them drifts and scales too, so no
// scaled edge shows. `away`: the pointer has been still while playing.
const FADE = "transition-opacity duration-300 ease-out";
const DRIFT = "transition-[translate,scale] duration-300 ease-out";

// What plays, and the way out.
export const TopBar = ({
  away,
  casting,
  item,
  lastAired,
  title,
  label,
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
  onWake: () => void;
  onClose: () => void;
}) => (
  <div
    className={cn(
      "absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-4 pt-4 pb-12 macos:px-0 macos:pt-0",
      FADE,
      away && "opacity-0",
    )}
  >
    <div
      data-tauri-drag-region="deep"
      className={cn(
        "flex origin-top items-start gap-3 macos:h-(--toolbar-h) macos:items-center macos:ps-(--toolbar-inset) macos:pe-4",
        DRIFT,
        away && "-translate-y-2 scale-98",
      )}
    >
      {casting ? (
        <div className="flex-1" />
      ) : (
        <TitleInfo item={item} lastAired={lastAired} title={title} label={label} onWake={onWake} />
      )}
      <Tip label={msg.close()} keys={["Esc"]} side="bottom">
        <Button size="icon-sm" variant="ghost" className={CONTROL} onClick={onClose} aria-label={msg.close_player()}>
          <X className="size-5" />
        </Button>
      </Tip>
    </div>
  </div>
);

// The scrubber over the transport: play, volume, time, then the tracks, the
// TVs, picture-in-picture, the corner and full screen.
export const BottomBar = ({
  away,
  imdbId,
  file,
  time,
  buffered,
  available,
  duration,
  onScrub,
  onTime,
  onSeek,
  paused,
  onToggle,
  volume,
  muted,
  onVolume,
  onMute,
  rate,
  audioIdx,
  onAudio,
  subs,
  cast,
  remote,
  pip,
  onMinimize,
  full,
  onFullscreen,
}: {
  away: boolean;
  imdbId: string;
  file: MediaFile;
  time: number;
  buffered: number;
  available?: number;
  duration: number;
  onScrub: (on: boolean) => void;
  onTime: (t: number) => void;
  onSeek: (t: number) => void;
  paused: boolean;
  onToggle: () => void;
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
  onMute: () => void;
  rate: number;
  audioIdx: number;
  onAudio: (i: number) => void;
  subs: ReturnType<typeof useSubtitles>;
  cast: Cast;
  remote: AirPlay;
  // Offered only where the browser can.
  pip?: () => void;
  onMinimize?: () => void;
  full: boolean;
  onFullscreen: () => void;
}) => (
  <div
    className={cn(
      "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-4 pt-12 pb-3",
      FADE,
      away && "opacity-0",
    )}
  >
    <div className={cn("origin-bottom space-y-1", DRIFT, away && "translate-y-2 scale-98")}>
      <Scrubber
        imdbId={imdbId}
        file={file}
        time={time}
        buffered={buffered}
        available={available}
        duration={duration}
        onScrub={onScrub}
        onChange={onTime}
        onSeek={onSeek}
      />
      <div className="flex items-center gap-1">
        <Tip label={paused ? msg.play() : msg.pause()} keys={["Space", "k"]}>
          <Button
            size="icon-sm"
            variant="ghost"
            className={CONTROL}
            onClick={onToggle}
            aria-label={paused ? msg.play() : msg.pause()}
          >
            <PlayPause paused={paused} className="size-5" />
          </Button>
        </Tip>
        <Volume volume={volume} muted={muted} onVolume={onVolume} onMute={onMute} className={CONTROL} />
        <span className="ml-1 flex items-center gap-1 text-xs tabular-nums text-white/70">
          <TimeField time={time} onSeek={onSeek} />
          <span className="text-white/50">/ {clock(duration)}</span>
        </span>
        {rate !== 1 && <span className="ml-2 text-xs text-white/60">{rate}×</span>}
        <div className="ml-auto flex items-center gap-1">
          {file.audio.length > 1 && <AudioMenu file={file} audioIdx={audioIdx} className={CONTROL} onPick={onAudio} />}
          {file.subtitles.length > 0 && remote.state !== "connected" && (
            <SubtitleMenu file={file} subs={subs} className={CONTROL} />
          )}
          {(cast.devices.length > 0 || remote.state !== "none") && (
            <PlayOnMenu cast={cast} remote={remote} className={CONTROL} />
          )}
          {pip && (
            <Tip label={msg.picture_in_picture()}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={CONTROL}
                onClick={pip}
                aria-label={msg.picture_in_picture()}
              >
                <PictureInPicture2 className="size-5" />
              </Button>
            </Tip>
          )}
          {onMinimize && (
            <Tip label={msg.mini_player()} keys={["i"]}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={CONTROL}
                onClick={onMinimize}
                aria-label={msg.mini_player()}
              >
                <Minimize2 className="size-5" />
              </Button>
            </Tip>
          )}
          <Tip label={full ? msg.exit_full_screen() : msg.full_screen()} keys={["f"]}>
            <Button
              size="icon-sm"
              variant="ghost"
              className={CONTROL}
              onClick={onFullscreen}
              aria-label={full ? msg.exit_full_screen() : msg.full_screen()}
            >
              {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
            </Button>
          </Tip>
        </div>
      </div>
    </div>
  </div>
);
