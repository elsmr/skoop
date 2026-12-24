import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "./utils";

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-4", className)} {...props} />;
}

// `label` names the list; arrows move along it, and with `orientation` set on
// Tabs, ↑/↓ instead of ←/→.
function TabsList({
  label,
  className,
  ...props
}: Omit<React.ComponentProps<typeof TabsPrimitive.List>, "aria-label"> & { label: string }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      aria-label={label}
      className={cn("flex gap-1 data-[orientation=vertical]:flex-col", className)}
      {...props}
    />
  );
}

const tabVariants = cva(
  "inline-flex shrink-0 items-center gap-2 rounded-full font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors duration-(--duration-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-35 data-[state=active]:bg-accent data-[state=active]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      size: {
        sm: "h-8.5 px-3 text-meta",
        md: "h-10 px-3.5 text-body",
      },
    },
    defaultVariants: { size: "md" },
  },
);

function TabsTrigger({
  className,
  size,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger> & VariantProps<typeof tabVariants>) {
  return <TabsPrimitive.Trigger data-slot="tabs-trigger" className={cn(tabVariants({ size }), className)} {...props} />;
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("min-w-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
      {...props}
    />
  );
}

export { Tabs, TabsContent, TabsList, TabsTrigger };
