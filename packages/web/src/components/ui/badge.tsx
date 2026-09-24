import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "radix-ui";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary: "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "bg-destructive text-white focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40 [a&]:hover:bg-destructive/90",
        outline: "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
        // A boxed short word naming a format: 4K, HDR, CC, torznab.
        tag: "h-5 rounded-[3px] border-current/40 px-1.5 py-0 text-[10px] font-semibold tracking-wide text-muted-foreground",
        // Over a picture.
        glass: "h-6 border-0 bg-black/55 px-1.5 py-0 text-[11px] text-white/90 glass",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

// `tip` is the longer reading: shown on hover and read out in place of the
// short text.
function Badge({
  className,
  variant = "default",
  asChild = false,
  tip,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean; tip?: string }) {
  const Comp = asChild ? Slot.Root : "span";
  const badge = (
    <Comp
      data-slot="badge"
      data-variant={variant}
      aria-label={tip}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
  if (tip === undefined) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{badge}</TooltipTrigger>
      <TooltipContent side="bottom">{tip}</TooltipContent>
    </Tooltip>
  );
}

export { Badge, badgeVariants };
