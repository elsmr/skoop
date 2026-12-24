import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn, PortalContainer, surface } from "./utils";

const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;
const PopoverAnchor = PopoverPrimitive.Anchor;
const PopoverClose = PopoverPrimitive.Close;

// A panel opened by a click or by focus, in the menus' family: raised ink, no outline. Portals like the menus do, so
// inside a Picture-in-Picture window it lands in that window.
function PopoverContent({
  className,
  sideOffset = 6,
  container,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & { container?: Element | null }) {
  const fallback = React.useContext(PortalContainer);
  return (
    <PopoverPrimitive.Portal container={container ?? fallback}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        sideOffset={sideOffset}
        className={cn(
          surface,
          "z-(--z-popover) origin-(--radix-popover-content-transform-origin) p-3 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

function PopoverArrow({ className, ...props }: React.ComponentProps<typeof PopoverPrimitive.Arrow>) {
  return <PopoverPrimitive.Arrow className={cn("fill-popover", className)} {...props} />;
}

export { Popover, PopoverAnchor, PopoverArrow, PopoverClose, PopoverContent, PopoverTrigger };
