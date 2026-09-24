import { Lock } from "lucide-react";
import * as React from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { cn } from "@/shared/utils";

// A labelled control with an optional hint. Stacked by default; `inline`
// puts the control at the right edge, for a switch or a short picker.
function Field({
  label,
  hint,
  htmlFor,
  inline = false,
  className,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  htmlFor?: string;
  inline?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const hintEl = hint && <p className={cn("text-xs text-muted-foreground", !inline && "mt-1")}>{hint}</p>;
  if (inline)
    return (
      <div className={cn("flex items-center justify-between gap-4", className)}>
        <div>
          <label htmlFor={htmlFor} className="text-sm">
            {label}
          </label>
          {hintEl}
        </div>
        {children}
      </div>
    );
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm">
        {label}
      </label>
      {children}
      {hintEl}
    </div>
  );
}

// Where a control would be, for a setting fixed somewhere this page cannot
// write (config.toml, the environment). Sized like the control it stands for.
function Locked({ tip, label, size = "default" }: { tip: string; label: string; size?: "sm" | "default" }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable so keyboard users can open the tooltip
          tabIndex={0}
          className={cn(
            "flex shrink-0 items-center justify-center text-muted-foreground",
            size === "sm" ? "size-8" : "size-9",
          )}
        >
          <Lock aria-label={label} className="size-4" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

export { Field, Locked };
