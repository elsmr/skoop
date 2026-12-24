import { Maximize2, PictureInPicture2, Square, X } from "lucide-react";
import { Poster } from "@/shared/Poster";
import { Tip } from "@/shared/Shortcuts";
import { IconButton, Spinner, cn } from "@skoop/ui";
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
  const controls =
    "text-scrim-foreground/80 hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:text-scrim-foreground";
  const play = (
    <Tip label={paused ? msg.play() : msg.pause()} keys={["Space"]}>
      <IconButton size="sm" className={controls} onClick={onToggle} label={paused ? msg.play() : msg.pause()}>
        {waiting && !paused ? <Spinner size="xl" /> : <PlayPause paused={paused} className="size-5" />}
      </IconButton>
    </Tip>
  );
  const close = (
    <Tip label={tv ? msg.close_keep_playing_on_tv() : msg.close()} keys={["Esc"]}>
      <IconButton size="sm" className={controls} onClick={onDismiss} label={msg.close_mini_player()}>
        <X className="size-5" />
      </IconButton>
    </Tip>
  );
  const expand = (
    <Tip label={msg.back_to_the_player()}>
      <IconButton size="sm" className={controls} onClick={onExpand} label={msg.back_to_the_player()}>
        <Maximize2 className="size-4" />
      </IconButton>
    </Tip>
  );

  if (tv)
    return (
      <div className="flex items-center gap-3 p-2 pr-1 text-scrim-foreground">
        <button
          type="button"
          onClick={onExpand}
          aria-label={msg.back_to_the_remote()}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-1 focus-visible:ring-scrim-foreground/60"
        >
          <div className="w-9 shrink-0">
            <Poster imdbId={imdbId} title={title} src={poster} className="rounded-sm" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-body font-medium">
              <Dots text={label ? `${title} · ${label}` : title} />
            </div>
            <div className="truncate text-meta text-scrim-foreground/60">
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
          <IconButton size="sm" className={controls} onClick={onStop} label={msg.stop_casting()}>
            <Square className="size-4 fill-current" />
          </IconButton>
        </Tip>
        {close}
      </div>
    );

  return (
    <div className="group absolute inset-0 text-scrim-foreground">
      <button
        type="button"
        onClick={onExpand}
        aria-label={msg.back_to_the_player()}
        className="absolute inset-0 outline-none"
      />
      {waiting && !paused && (
        <Spinner
          size="2xl"
          label={msg.loading()}
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2 text-scrim-foreground/70"
        />
      )}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 flex items-center gap-0.5 bg-gradient-to-t from-scrim/80 to-transparent px-1.5 pt-6 pb-1 transition-opacity duration-(--duration-base)",
          "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
          paused && "opacity-100",
        )}
      >
        {play}
        <span className="min-w-0 flex-1 truncate px-1 text-meta">
          <Dots text={label ? `${title} · ${label}` : title} />
        </span>
        {pip && (
          <Tip label={msg.picture_in_picture()}>
            <IconButton size="sm" className={controls} onClick={onPip} label={msg.picture_in_picture()}>
              <PictureInPicture2 className="size-4" />
            </IconButton>
          </Tip>
        )}
        {expand}
        {close}
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-scrim-foreground/20">
        <div
          className="h-full bg-scrim-foreground/90"
          style={{ width: `${duration ? Math.min(100, (time / duration) * 100) : 0}%` }}
        />
      </div>
    </div>
  );
};
