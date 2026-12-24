import type * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const indicatorVariants = cva("pointer-events-none shrink-0 rounded-full ring-2 ring-background", {
  variants: {
    tone: {
      primary: "bg-primary text-primary-foreground",
      destructive: "bg-destructive text-background",
      muted: "bg-muted-foreground text-background",
    },
    // A dot without a count; with one, a pill wide enough for it.
    kind: {
      dot: "size-2",
      count: "grid h-4.5 min-w-4.5 place-items-center px-1 text-2xs leading-none font-semibold tabular-nums",
    },
  },
  defaultVariants: { tone: "primary", kind: "dot" },
});

// Something wants attention, or how many: the downloads alert, a count on a
// button. Silent: the thing it sits on says it in its own name.
function Indicator({
  count,
  tone,
  className,
  ...props
}: Omit<React.ComponentProps<"span">, "children"> &
  Pick<VariantProps<typeof indicatorVariants>, "tone"> & { count?: number }) {
  return (
    <span
      data-slot="indicator"
      aria-hidden
      className={cn(indicatorVariants({ tone, kind: count === undefined ? "dot" : "count" }), className)}
      {...props}
    >
      {count}
    </span>
  );
}

export { Indicator };
