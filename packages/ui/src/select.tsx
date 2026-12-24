import * as React from "react";
import { cn } from "./utils";

// The platform's own select: its picker is the one people know on every
// device, phones especially. Sized like Input; full width unless told.
function Select({
  className,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"select">, "size"> & { size?: "sm" | "default" }) {
  return (
    <select
      data-slot="select"
      className={cn(
        "w-full rounded-lg border border-input bg-background px-2 text-foreground outline-none focus-visible:border-ring focus-visible:inset-ring-1 focus-visible:inset-ring-ring disabled:opacity-50",
        size === "sm" ? "h-7 text-meta" : "h-9 text-body",
        className,
      )}
      {...props}
    />
  );
}

export { Select };
