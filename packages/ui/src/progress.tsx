import { cn } from "./utils";

type ProgressLineProps = {
  /** 0–1; clamped. */
  value: number;
  tone?: "watch" | "download" | "stalled";
  /** A band sweeps the fill while bytes arrive; none under reduced motion. */
  live?: boolean;
  /** Over artwork the track is light and thinner, in either theme. */
  over?: "page" | "art";
  className?: string;
};

const TONE = { watch: "bg-primary", download: "bg-foreground", stalled: "bg-muted-foreground/40" };
// The fill is never shorter than it is high, so a start still shows.
const OVER = {
  page: { track: "h-(--progress-h) bg-border", fill: "min-w-(--progress-h)" },
  art: { track: "h-(--progress-h-art) bg-scrim-foreground/30", fill: "min-w-(--progress-h-art)" },
};

// Decorative: every caller says the same thing in words beside it.
function ProgressLine({ value, tone = "watch", live = false, over = "page", className }: ProgressLineProps) {
  return (
    <span
      aria-hidden
      data-slot="progress-line"
      className={cn("block overflow-hidden rounded-full", OVER[over].track, className)}
    >
      <span
        className={cn(
          "relative block h-full overflow-hidden rounded-full transition-[width] duration-(--duration-slow)",
          OVER[over].fill,
          TONE[tone],
          live &&
            "after:absolute after:inset-0 after:bg-linear-to-r after:from-transparent after:via-background/45 after:to-transparent after:content-[''] after:animate-[shimmer_var(--duration-shimmer)_linear_infinite] motion-reduce:after:hidden",
        )}
        style={{ width: `${Math.min(Math.max(value, 0), 1) * 100}%` }}
      />
    </span>
  );
}

export { ProgressLine };
