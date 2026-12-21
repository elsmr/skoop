import * as React from "react";
import { ChevronDown } from "lucide-react";
import { Button, IconButton } from "./button";
import { cn } from "./utils";

// A main action with a menu of alternatives at its right edge, as one pill: the halves meet flat, a hairline between
// them. Composed, not configured — the main Button, then a DropdownMenu whose trigger is a SplitButtonTrigger; give
// both halves the same size and variant so they share a height and a fill.
function SplitButton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="split-button"
      className={cn(
        "inline-flex items-stretch [&>*:not(:first-child)]:rounded-l-none [&>*:not(:last-child)]:rounded-r-none",
        className,
      )}
      {...props}
    />
  );
}

// The menu half. `label` names the menu; `hint` shows its current choice beside the chevron on wider screens and is
// read after the label, so what is said contains what is seen.
function SplitButtonTrigger({
  label,
  hint,
  size = "default",
  variant = "default",
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "children"> & {
  label: string;
  hint?: string;
  size?: "xs" | "sm" | "default" | "lg";
  variant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const seam = "border-l border-current/20";
  if (!hint)
    return (
      <IconButton label={label} size={size} variant={variant} className={cn(seam, className)} {...props}>
        <ChevronDown aria-hidden />
      </IconButton>
    );
  return (
    <Button
      size={size}
      variant={variant}
      aria-label={`${label}, ${hint}`}
      className={cn(seam, "gap-1.5 px-3 has-[>svg]:px-3", className)}
      {...props}
    >
      <span className="hidden max-w-28 truncate text-meta font-normal sm:inline">{hint}</span>
      <ChevronDown aria-hidden />
    </Button>
  );
}

export { SplitButton, SplitButtonTrigger };
