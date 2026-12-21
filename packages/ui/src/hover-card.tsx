import * as React from "react";
import { HoverCard as HoverCardPrimitive } from "radix-ui";
import { cn, PortalContainer, surface } from "./utils";

const HoverCard = HoverCardPrimitive.Root;
const HoverCardTrigger = HoverCardPrimitive.Trigger;

// A peek at what a link or a heading leads to, on hover or focus. Radix takes its links out of the tab order
// (the trigger itself must lead to the same place), so nothing that only lives in here is reachable by keyboard.
function HoverCardContent({
  className,
  sideOffset = 8,
  container,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content> & { container?: Element | null }) {
  const fallback = React.useContext(PortalContainer);
  return (
    <HoverCardPrimitive.Portal container={container ?? fallback}>
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        sideOffset={sideOffset}
        className={cn(
          surface,
          "z-(--z-popover) origin-(--radix-hover-card-content-transform-origin) p-3 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-98 motion-reduce:data-[state=open]:zoom-in-100",
          className,
        )}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  );
}

export { HoverCard, HoverCardContent, HoverCardTrigger };
