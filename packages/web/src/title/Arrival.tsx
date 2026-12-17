import type { MediaFile } from "@skoop/contract";
import { percent } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { cn } from "@/shared/utils";

// How much of a file still downloading is on disk: the episode's share from the
// live snapshot when there is one, else what the file list last said.
export const arrivedShare = (file: Pick<MediaFile, "size" | "downloading">, progress?: number) =>
  progress ?? (file.downloading && file.size > 0 ? file.downloading.downloaded / file.size : 0);

// Rounded down, so a file a few bytes short never reads as 100%.
export const arrivingPlays = (share: number) => msg.arriving_plays({ percent: percent(Math.floor(share * 100) / 100) });

// What of a file is on disk, drawn as the player draws its buffered range: a
// hairline lit as far as the bytes go, brighter once the file plays. Sits along
// the bottom edge of whatever positioned box holds it, above the play overlay a
// hover or focus brings; tokens rather than white so it reads on a still and on
// the bare placeholder, light or dark.
export const ArrivalLine = ({ share, ready, className }: { share: number; ready: boolean; className?: string }) => (
  <span
    aria-hidden
    className={cn("absolute inset-x-0 bottom-0 z-10 h-0.5 overflow-hidden bg-background/60", className)}
  >
    <span className="absolute inset-0 bg-foreground/10" />
    <span
      className={cn(
        "absolute inset-y-0 left-0 transition-[width] duration-700 ease-out motion-reduce:transition-none",
        ready ? "bg-foreground/60" : "bg-foreground/25",
      )}
      style={{ width: `${Math.min(Math.max(share, 0), 1) * 100}%` }}
    />
  </span>
);
