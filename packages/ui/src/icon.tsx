import type * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "./utils";

const SIZE = {
  xs: "size-3",
  sm: "size-3.5",
  md: "size-4",
  lg: "size-4.5",
  xl: "size-5",
  "2xl": "size-8",
  "3xl": "size-10",
} as const;

type IconSize = keyof typeof SIZE;

// Decorative unless `label` names it: then it is an image read out by that name.
function Icon({
  icon: Glyph,
  size = "md",
  label,
  className,
  ...props
}: Omit<React.ComponentProps<LucideIcon>, "aria-label" | "aria-hidden" | "role" | "size"> & {
  icon: LucideIcon;
  size?: IconSize;
  label?: string;
}) {
  return (
    <Glyph
      data-slot="icon"
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined || undefined}
      className={cn("shrink-0", SIZE[size], className)}
      {...props}
    />
  );
}

export { Icon, type IconSize };
