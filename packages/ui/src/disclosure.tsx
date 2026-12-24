import * as React from "react";
import { ChevronRight } from "lucide-react";
import { Collapsible as CollapsiblePrimitive } from "radix-ui";
import { cn } from "./utils";

// More that is there when asked for: a download's details, advanced settings,
// what lies outside a profile.
function Disclosure(props: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  return <CollapsiblePrimitive.Root data-slot="disclosure" {...props} />;
}

// A quiet line with a chevron that turns when open; `children` is the label.
// With `asChild` the child is the whole trigger (an IconButton, say), drawn by the caller.
function DisclosureTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Trigger>) {
  if (props.asChild)
    return (
      <CollapsiblePrimitive.Trigger data-slot="disclosure-trigger" className={className} {...props}>
        {children}
      </CollapsiblePrimitive.Trigger>
    );
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="disclosure-trigger"
      className={cn(
        "group/disclosure inline-flex items-center gap-1 rounded-sm text-meta text-muted-foreground outline-none transition-colors duration-(--duration-fast) select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
      {...props}
    >
      <ChevronRight
        aria-hidden
        className="size-3.5 shrink-0 transition-transform duration-(--duration-fast) group-data-[state=open]/disclosure:rotate-90"
      />
      {children}
    </CollapsiblePrimitive.Trigger>
  );
}

// Fades in when opened; no height tween, which would need overflow hidden and clip focus rings.
function DisclosureContent({ className, ...props }: React.ComponentProps<typeof CollapsiblePrimitive.Content>) {
  return (
    <CollapsiblePrimitive.Content
      data-slot="disclosure-content"
      className={cn(
        "duration-(--duration-base) ease-(--ease-out) data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-1",
        className,
      )}
      {...props}
    />
  );
}

export { Disclosure, DisclosureContent, DisclosureTrigger };
