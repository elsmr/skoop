import * as React from "react";
import { cva } from "class-variance-authority";
import { cn } from "./utils";

type Option<V> = { value: V; label: string; icon?: React.ReactNode; swatch?: string };

const group = cva("grid auto-cols-fr grid-flow-col gap-0.5 p-0.75", {
  variants: {
    size: { sm: "rounded-full", default: "rounded-full", tile: "rounded-lg" },
    // `picture` sits over art or video, where the page's colours do not hold.
    // `panel` is a row of a panel over the picture: no trough, the choice a soft wash, and the row draws the focus.
    tone: { page: "bg-muted", picture: "bg-scrim/40 backdrop-blur-sm", panel: "rounded-none p-0" },
  },
});

const segment = cva("flex items-center justify-center gap-1.5 outline-none transition-colors [&_svg]:size-3.5", {
  variants: {
    size: {
      sm: "min-w-9 rounded-full px-3 py-1 text-meta",
      default: "rounded-full py-1.5 text-body",
      // A picture of the choice over its name.
      tile: "flex-col gap-1 rounded-md p-1 text-2xs font-medium",
    },
    tone: {
      page: "text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:bg-foreground data-[state=checked]:text-background",
      picture:
        "font-medium text-scrim-foreground/80 hover:text-scrim-foreground focus-visible:ring-2 focus-visible:ring-scrim-foreground data-[state=checked]:bg-scrim-foreground data-[state=checked]:text-scrim",
      panel:
        "min-h-7.5 rounded-sm px-1 text-muted-foreground hover:text-foreground data-[state=checked]:bg-foreground/16 data-[state=checked]:font-medium data-[state=checked]:text-foreground",
    },
  },
});

// One of a few choices, all in view; ←/→ move the choice, stopping at the ends, and Tab leaves the group.
// Not Radix's radio group, which takes ↑/↓ as well, those being the way between rows in a panel, and picks
// whatever focus lands on while an arrow is down, so passing over a group with nothing chosen chose for you.
// Options share the width equally; a swatch shows in place of its label,
// which is then read out instead. `children` go after the options, inside the
// group but outside the choice (a custom colour picker, say).
function Segmented<V extends string | number>({
  label,
  value,
  options,
  onChange,
  size = "default",
  tone = "page",
  className,
  children,
}: {
  label: string;
  value: V | undefined;
  options: readonly Option<V>[];
  onChange: (v: V) => void;
  size?: "sm" | "default" | "tile";
  tone?: "page" | "picture" | "panel";
  className?: string;
  children?: React.ReactNode;
}) {
  const chosen = options.findIndex((o) => o.value === value);
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const at = i + (e.key === "ArrowRight" ? 1 : -1);
    const next = options[at];
    if (!next) return;
    e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[at]?.focus();
    onChange(next.value);
  };
  return (
    <div
      data-slot="segmented"
      role="radiogroup"
      aria-label={label}
      aria-orientation="horizontal"
      className={cn(group({ size, tone }), className)}
    >
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={i === chosen}
          data-state={i === chosen ? "checked" : "unchecked"}
          // One stop for the group: the choice, or the first while there is none.
          tabIndex={i === Math.max(0, chosen) ? 0 : -1}
          onKeyDown={(e) => onKeyDown(e, i)}
          onClick={() => i !== chosen && onChange(o.value)}
          aria-label={o.swatch ? o.label : undefined}
          className={cn(segment({ size, tone }))}
        >
          {o.swatch ? (
            <span className="size-4 rounded-full border border-scrim/20" style={{ background: o.swatch }} />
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

export { Segmented };
