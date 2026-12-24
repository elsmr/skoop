import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { Slot } from "radix-ui";
import { cn } from "./utils";

// Tinted, not outlined: the tone is carried by the wash and the icon, and the text stays foreground so it keeps its
// contrast on either theme.
const calloutVariants = cva(
  "flex items-start gap-3 rounded-lg px-4 py-3 text-body text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0",
  {
    variants: {
      tone: {
        info: "bg-info/12 [&>svg]:text-info",
        warning: "bg-warning/14 [&>svg]:text-warning",
        error: "bg-destructive/12 [&>svg]:text-destructive",
      },
    },
    defaultVariants: { tone: "info" },
  },
);

const ICON = { info: Info, warning: TriangleAlert, error: CircleAlert } as const;

// A notice in the page's flow: what is wrong or worth knowing, and what to do about it. Not live by itself; pass
// `role="alert"` or `role="status"` when it appears in answer to something, or `role="region"` with
// `aria-labelledby` when a CalloutTitle heads it. `icon` replaces the tone's own.
function Callout({
  tone,
  icon,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof calloutVariants> & { icon?: React.ReactElement }) {
  const Mark = ICON[tone ?? "info"];
  return (
    <div data-slot="callout" data-tone={tone ?? "info"} className={cn(calloutVariants({ tone }), className)} {...props}>
      {icon ?? <Mark aria-hidden />}
      <div className="min-w-0 flex-1 space-y-1.5">{children}</div>
    </div>
  );
}

// `asChild` around an h2/h3 where the notice belongs in the outline.
function CalloutTitle({ className, asChild = false, ...props }: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const Root = asChild ? Slot.Root : "div";
  return <Root data-slot="callout-title" className={cn("font-medium", className)} {...props} />;
}

export { Callout, CalloutTitle };
