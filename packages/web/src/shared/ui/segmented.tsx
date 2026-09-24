import * as React from "react";
import { cn } from "@/shared/utils";

type Option<V> = { value: V; label: string; icon?: React.ReactNode; swatch?: string };

// One of a few choices, all in view. Options share the width equally;
// a swatch shows in place of its label, which is then read out instead.
// `children` go after the options, inside the group.
function Segmented<V extends string | number>({
  label,
  value,
  options,
  onChange,
  size = "default",
  className,
  children,
}: {
  label: string;
  value: V | undefined;
  options: readonly Option<V>[];
  onChange: (v: V) => void;
  size?: "sm" | "default";
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-muted p-1", className)}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.swatch ? o.label : undefined}
          onClick={() => onChange(o.value)}
          className={cn(segmentClass(size), value === o.value && "bg-background text-foreground shadow-sm")}
        >
          {o.swatch ? (
            <span className="size-4 rounded-full border border-black/20" style={{ background: o.swatch }} />
          ) : (
            <>
              {o.icon}
              {o.label}
            </>
          )}
        </button>
      ))}
      {children}
    </div>
  );
}

// For a custom segment passed as a child, so it lines up with the rest.
const segmentClass = (size: "sm" | "default") =>
  cn(
    "flex items-center justify-center gap-1.5 rounded-md text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring [&_svg]:size-3.5",
    size === "sm" ? "min-w-9 px-3 py-1 text-xs" : "py-1.5 text-sm",
  );

export { Segmented, segmentClass };
