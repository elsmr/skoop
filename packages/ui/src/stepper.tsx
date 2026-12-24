import type * as React from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "./utils";

// One of an ordered run of values, stepped through: − 150% +. A single focus
// stop that ←/→ change in place, so up and down stay free to move between
// rows. `now` is where the value sits in the run, for a screen reader; `text`
// says it. `onStep` is not called past either end.
function Stepper({
  label,
  text,
  now,
  onStep,
  atMin = false,
  atMax = false,
  ends = [<Minus key="less" />, <Plus key="more" />],
  className,
}: {
  label: string;
  text: string;
  now: number;
  onStep: (by: 1 | -1) => void;
  atMin?: boolean;
  atMax?: boolean;
  // What the two sides show: the signs, unless words say it better.
  ends?: [React.ReactNode, React.ReactNode];
  className?: string;
}) {
  const step = (by: 1 | -1) => (by < 0 ? atMin : atMax) || onStep(by);
  const end = (by: 1 | -1, off: boolean) => (
    <span
      aria-hidden
      aria-disabled={off || undefined}
      onClick={() => step(by)}
      className="grid h-full min-w-11 cursor-pointer place-items-center rounded-full px-3 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground aria-disabled:pointer-events-none aria-disabled:opacity-30 [&_svg]:size-3.5"
    >
      {ends[by < 0 ? 0 : 1]}
    </span>
  );
  return (
    <div
      data-slot="stepper"
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={now}
      aria-valuetext={text}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        step(e.key === "ArrowRight" ? 1 : -1);
      }}
      className={cn(
        "grid h-8 grid-cols-[auto_1fr_auto] items-center rounded-full bg-muted text-meta outline-none select-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {end(-1, atMin)}
      <span className="px-1 text-center font-medium whitespace-nowrap tabular-nums">{text}</span>
      {end(1, atMax)}
    </div>
  );
}

export { Stepper };
