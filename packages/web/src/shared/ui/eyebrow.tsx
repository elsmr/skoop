import * as React from "react";
import { cn } from "@/shared/utils";
import { Slot } from "radix-ui";

// The small capitals over a group: a section of settings, a list, a card.
function Eyebrow({ className, asChild = false, ...props }: React.ComponentProps<"h3"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "h3";
  return (
    <Comp
      className={cn("text-[11px] font-medium uppercase tracking-wide text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Eyebrow };
