import type * as React from "react";
import { cn } from "./utils";

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-grid h-5.5 min-w-5.5 place-items-center rounded-sm bg-secondary px-1.5 font-sans text-2xs font-semibold text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

// Keys pressed together, ⇧ P or ⌘ ↵: one <kbd> around the keys, as HTML marks a combination.
function KbdCombo({ keys, className, ...props }: Omit<React.ComponentProps<"kbd">, "children"> & { keys: string[] }) {
  return (
    <kbd data-slot="kbd-combo" className={cn("inline-flex items-center gap-0.5", className)} {...props}>
      {keys.map((k) => (
        <Kbd key={k}>{k}</Kbd>
      ))}
    </kbd>
  );
}

export { Kbd, KbdCombo };
