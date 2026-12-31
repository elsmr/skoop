import { Download, Play, RotateCcw, Tv } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { Button, Spinner, DUR, EASE } from "@skoop/ui";
import { percent } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { PlayPause } from "@/player/Controls";
import { clock } from "@/player/labels";
import type { PlayLink } from "@skoop/contract";

// What fills the player instead of the picture, and what sits over it.

// The daemon is building the index this file needs before it can play, or
// the file is still downloading (`downloading`, 0–1) and its first seconds
// are not here yet, or its download has no file list yet (`unlisted`), or
// there is no download yet (`starting`).
export const Preparing = ({
  ratio,
  downloading,
  unlisted,
  starting,
}: {
  ratio?: number;
  downloading?: number;
  unlisted?: boolean;
  starting?: boolean;
}) => (
  <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
    <Spinner size="2xl" className="text-scrim-foreground/70" />
    <p className="text-scrim-foreground/80">
      {starting
        ? msg.finding_release()
        : unlisted
          ? msg.fetching_metadata()
          : downloading !== undefined
            ? `${msg.waiting_for_download()} · ${percent(downloading)}`
            : ratio === undefined
              ? msg.preparing_for_playback()
              : `${msg.preparing_for_playback_progress()} · ${percent(ratio)}`}
    </p>
    {!starting && (
      <p className="max-w-md text-balance text-meta text-scrim-foreground/50">
        {unlisted || downloading !== undefined ? msg.downloading_hint() : msg.preparing_hint()}
      </p>
    )}
  </div>
);

// This browser cannot play the file: why, and every other way to watch it.
export const Unplayable = ({
  reason,
  links,
  download,
  onRetry,
}: {
  reason: string;
  links?: PlayLink[];
  download: string;
  // Set when a failure at runtime might not happen again.
  onRetry?: () => void;
}) => (
  <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
    <p className="max-w-md text-balance text-scrim-foreground/80">{reason}</p>
    <div className="flex flex-wrap justify-center gap-2">
      {onRetry && (
        <Button variant="secondary" size="sm" icon={<RotateCcw />} onClick={onRetry}>
          {msg.try_again()}
        </Button>
      )}
      {links?.map((l) => (
        <Button key={l.player} variant="secondary" size="sm" asChild>
          <a href={l.url} target="_blank" rel="noreferrer">
            <Play className="size-4" /> {msg.open_in({ name: l.player })}
          </a>
        </Button>
      ))}
      <Button variant="secondary" size="sm" asChild>
        <a href={download}>
          <Download className="size-4" /> {msg.download()}
        </a>
      </Button>
    </div>
  </div>
);

// In the middle for as long as it is paused. `pausing`: it came of a pause, so
// it starts as the bars it replaces.
export const BigPlay = ({ time, pausing, onPlay }: { time: number; pausing: boolean; onPlay: () => void }) => (
  <m.div
    data-zone="center"
    data-flash
    initial={{ opacity: 0, scale: 0.8 }}
    animate={{ opacity: 1, scale: 1 }}
    transition={{ duration: DUR.base, ease: EASE.out }}
    className="absolute inset-0 m-auto size-20"
  >
    <Button
      data-nav="center"
      variant="glass"
      onClick={onPlay}
      onMouseDown={(e) => e.preventDefault()}
      aria-label={time > 0 ? msg.play_from({ time: clock(time) }) : msg.play()}
      className="size-full rounded-full border border-scrim-foreground/12"
    >
      <PlayPause paused from={pausing ? false : undefined} className="size-9" />
    </Button>
  </m.div>
);

// `downloading` (0–1): the file is still downloading, and the wait may be for it.
export const Buffering = ({ downloading }: { downloading?: number }) => (
  <div className="pointer-events-none absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-3">
    <Spinner
      size="3xl"
      label={downloading === undefined ? msg.loading() : undefined}
      className="text-scrim-foreground/70"
    />
    {downloading !== undefined && (
      <p className="text-meta text-scrim-foreground/70">
        {msg.state_downloading()} · {percent(downloading)}
      </p>
    )}
  </div>
);

// AirPlay or the browser's Chromecast has the picture.
export const OnTv = ({ connected }: { connected: boolean }) => (
  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-scrim-foreground/80">
    <Tv className="size-10" />
    <p>{connected ? msg.playing_on_tv() : msg.connecting()}</p>
  </div>
);

// Playing again pulses out of the middle, where the button was.
export const PlayFlash = ({ flash }: { flash?: number }) => (
  <AnimatePresence>
    {flash !== undefined && (
      <m.div
        key={flash}
        initial={{ opacity: 0.9, scale: 0.8 }}
        animate={{ opacity: 0, scale: 1.4 }}
        exit={{ opacity: 0 }}
        transition={{ duration: DUR.flash, ease: EASE.out }}
        className="pointer-events-none absolute inset-0 m-auto grid size-20 place-items-center rounded-full border border-scrim-foreground/10 bg-scrim/40 text-scrim-foreground glass"
        aria-hidden
        data-flash
      >
        <PlayPause paused className="size-9" />
      </m.div>
    )}
  </AnimatePresence>
);
