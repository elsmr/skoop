import * as React from "react";
import { cn } from "@/shared/utils";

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
        "w-full rounded-md border bg-input/30 px-2 text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
        size === "sm" ? "h-7 text-xs" : "h-9 text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Select };
