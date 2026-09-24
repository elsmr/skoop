import { Loader2, Maximize2, PictureInPicture2, Square, X } from "lucide-react";
import { Poster } from "@/components/Poster";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { m as msg } from "@/paraglide/messages";
import { Dots, PlayPause } from "@/player/Controls";

// The player folded into a corner while the library is used. With a picture
// it is the picture, a hairline of progress and a row that shows on hover;
// with a TV playing there is nothing to show, so the row is always there.
// The card itself is the way back to the full player.
export const Mini = ({
  imdbId,
  title,
  label,
  poster,
  tv,
  paused,
  waiting,
  time,
  duration,
  pip,
  onToggle,
  onStop,
  onPip,
  onExpand,
  onDismiss,
}: {
  imdbId: string;
  title: string;
  label?: string;
  poster?: string;
  // The TV's name while it plays; the card is a remote then.
  tv?: string;
  paused: boolean;
  waiting: boolean;
  time: number;
  duration: number;
  // Native picture-in-picture is available for this video.
  pip: boolean;
  onToggle: () => void;
  onStop: () => void;
  onPip: () => void;
  onExpand: () => void;
  onDismiss: () => void;
}) => {
  const controls = "text-white/80 hover:bg-white/10 hover:text-white focus-visible:text-white";
  const play = (
    <Tip label={paused ? msg.play() : msg.pause()} keys={["Space"]}>
      <Button
        size="icon-sm"
        variant="ghost"
        className={controls}
        onClick={onToggle}
        aria-label={paused ? msg.play() : msg.pause()}
      >
        {waiting && !paused ? (
          <Loader2 className="size-5 animate-spin" />
        ) : (
          <PlayPause paused={paused} className="size-5" />
        )}
      </Button>
    </Tip>
  );
  const close = (
    <Tip label={tv ? msg.close_keep_playing_on_tv() : msg.close()} keys={["Esc"]}>
      <Button
        size="icon-sm"
        variant="ghost"
        className={controls}
        onClick={onDismiss}
        aria-label={msg.close_mini_player()}
      >
        <X className="size-5" />
      </Button>
    </Tip>
  );
  const expand = (
    <Tip label={msg.back_to_the_player()}>
      <Button
        size="icon-sm"
        variant="ghost"
        className={controls}
        onClick={onExpand}
        aria-label={msg.back_to_the_player()}
      >
        <Maximize2 className="size-4" />
      </Button>
    </Tip>
  );

  if (tv)
    return (
      <div className="flex items-center gap-3 p-2 pr-1 text-white">
        <button
          type="button"
          onClick={onExpand}
          aria-label={msg.back_to_the_remote()}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-1 focus-visible:ring-white/60"
        >
          <div className="w-9 shrink-0">
            <Poster imdbId={imdbId} title={title} src={poster} className="rounded-sm" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">
              <Dots text={label ? `${title} · ${label}` : title} />
            </div>
            <div className="truncate text-xs text-white/60">
              {waiting
                ? msg.loading_on({ name: tv })
                : paused
                  ? msg.paused_on({ name: tv })
                  : msg.playing_on({ name: tv })}
            </div>
          </div>
        </button>
        {play}
        <Tip label={msg.stop_casting()}>
          <Button size="icon-sm" variant="ghost" className={controls} onClick={onStop} aria-label={msg.stop_casting()}>
            <Square className="size-4 fill-current" />
          </Button>
        </Tip>
        {close}
      </div>
    );

  return (
    <div className="group absolute inset-0 text-white">
      <button
        type="button"
        onClick={onExpand}
        aria-label={msg.back_to_the_player()}
        className="absolute inset-0 outline-none"
      />
      {waiting && !paused && (
        <Loader2 className="pointer-events-none absolute top-1/2 left-1/2 size-8 -translate-1/2 animate-spin text-white/70" />
      )}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 flex items-center gap-0.5 bg-gradient-to-t from-black/80 to-transparent px-1.5 pt-6 pb-1 transition-opacity duration-200",
          "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
          paused && "opacity-100",
        )}
      >
        {play}
        <span className="min-w-0 flex-1 truncate px-1 text-xs">
          <Dots text={label ? `${title} · ${label}` : title} />
        </span>
        {pip && (
          <Tip label={msg.picture_in_picture()}>
            <Button
              size="icon-sm"
              variant="ghost"
              className={controls}
              onClick={onPip}
              aria-label={msg.picture_in_picture()}
            >
              <PictureInPicture2 className="size-4" />
            </Button>
          </Tip>
        )}
        {expand}
        {close}
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/20">
        <div
          className="h-full bg-white/90"
          style={{ width: `${duration ? Math.min(100, (time / duration) * 100) : 0}%` }}
        />
      </div>
    </div>
  );
};
