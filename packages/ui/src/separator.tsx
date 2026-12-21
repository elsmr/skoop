import type * as React from "react";
import { Separator as SeparatorPrimitive } from "radix-ui";
import { cn } from "./utils";

// A hairline between groups; decorative unless told, as most are.
function Separator({
  className,
  orientation = "horizontal",
  decorative = true,
  ...props
}: React.ComponentProps<typeof SeparatorPrimitive.Root>) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn(
        "shrink-0 bg-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px",
        className,
      )}
      {...props}
    />
  );
}

// The dot between meta items: 2017 · 1h 35m. Not read out; the items carry the meaning.
function Dot({ className, ...props }: Omit<React.ComponentProps<"span">, "children">) {
  return (
    <span data-slot="dot" aria-hidden className={cn("select-none text-faint", className)} {...props}>
      ·
    </span>
  );
}

export { Dot, Separator };
