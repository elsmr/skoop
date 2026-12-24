import { Maximize, Minimize, PictureInPicture2, X } from "lucide-react";
import { Tip } from "@/shared/Shortcuts";
import { IconButton, cn } from "@skoop/ui";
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
const FADE = "transition-opacity duration-(--duration-slow) ease-out";
const DRIFT = "transition-[translate,scale] duration-(--duration-slow) ease-out";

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
    className={cn(
      "absolute inset-x-0 top-0 bg-gradient-to-b from-scrim/70 to-transparent px-4 pt-4 pb-12 macos:px-0 macos:pt-0",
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
      <Tip label={keep ? msg.close_keep_playing() : msg.close()} keys={["Esc"]} side="bottom">
        <IconButton size="sm" className={CONTROL} onClick={onClose} label={msg.close_player()}>
          <X className="size-5" />
        </IconButton>
      </Tip>
    </div>
  </div>
);

// The scrubber over the transport: play, volume, time, then the tracks, the
// TVs, picture-in-picture and full screen.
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
  full: boolean;
  onFullscreen: () => void;
}) => (
  <div
    className={cn(
      "absolute inset-x-0 bottom-0 bg-gradient-to-t from-scrim/80 to-transparent px-4 pt-12 pb-3",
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
          <IconButton size="sm" className={CONTROL} onClick={onToggle} label={paused ? msg.play() : msg.pause()}>
            <PlayPause paused={paused} className="size-5" />
          </IconButton>
        </Tip>
        <Volume volume={volume} muted={muted} onVolume={onVolume} onMute={onMute} className={CONTROL} />
        <span className="ml-1 flex items-center gap-1 text-meta tabular-nums text-scrim-foreground/70">
          <TimeField time={time} onSeek={onSeek} />
          <span className="text-scrim-foreground/50">/ {clock(duration)}</span>
        </span>
        {rate !== 1 && <span className="ml-2 text-meta text-scrim-foreground/60">{rate}×</span>}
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
              <IconButton size="sm" className={CONTROL} onClick={pip} label={msg.picture_in_picture()}>
                <PictureInPicture2 className="size-5" />
              </IconButton>
            </Tip>
          )}
          <Tip label={full ? msg.exit_full_screen() : msg.full_screen()} keys={["f"]}>
            <IconButton
              size="sm"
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
  </div>
);
