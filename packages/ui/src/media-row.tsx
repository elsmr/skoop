import type * as React from "react";
import { cn } from "./utils";

// A title in a list: its thumb, its name with any actions at the end of that
// line, and one line about it; `children` go under that (a progress bar, a
// disclosure). The caller brings the thumb — 16:9, with its own fallback for
// missing art — so the row knows nothing of where art comes from.
function MediaRow({
  thumb,
  title,
  meta,
  trailing,
  size = "sm",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  thumb: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  trailing?: React.ReactNode;
  size?: "sm" | "md";
}) {
  return (
    <div data-slot="media-row" className={cn("flex min-w-0 items-start gap-3", className)} {...props}>
      <div className={cn("shrink-0", size === "sm" ? "w-16" : "w-24")}>{thumb}</div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="min-w-0 flex-1 truncate text-body font-medium">{title}</div>
          {trailing}
        </div>
        {meta && <div className="truncate text-meta text-muted-foreground">{meta}</div>}
        {children}
      </div>
    </div>
  );
}

export { MediaRow };
