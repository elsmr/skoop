import * as React from "react";
import { cva } from "class-variance-authority";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { cn } from "./utils";

type Option<V> = { value: V; label: string; icon?: React.ReactNode; swatch?: string };

const group = cva("grid auto-cols-fr grid-flow-col gap-0.5 p-0.75", {
  variants: {
    size: { sm: "rounded-full", default: "rounded-full", tile: "rounded-lg" },
    // `picture` sits over art or video, where the page's colours do not hold.
    tone: { page: "bg-muted", picture: "bg-scrim/40 backdrop-blur-sm" },
  },
});

const segment = cva(
  "flex items-center justify-center gap-1.5 outline-none transition-colors focus-visible:ring-2 [&_svg]:size-3.5",
  {
    variants: {
      size: {
        sm: "min-w-9 rounded-full px-3 py-1 text-meta",
        default: "rounded-full py-1.5 text-body",
        // A picture of the choice over its name.
        tile: "flex-col gap-1 rounded-md p-1 text-2xs font-medium",
      },
      tone: {
        page: "text-muted-foreground hover:text-foreground focus-visible:ring-ring data-[state=checked]:bg-foreground data-[state=checked]:text-background",
        picture:
          "font-medium text-scrim-foreground/80 hover:text-scrim-foreground focus-visible:ring-scrim-foreground data-[state=checked]:bg-scrim-foreground data-[state=checked]:text-scrim",
      },
    },
  },
);

// One of a few choices, all in view; ←/→ move the choice, Tab leaves the group.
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
  tone?: "page" | "picture";
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="segmented"
      aria-label={label}
      orientation="horizontal"
      value={value === undefined ? "" : String(value)}
      onValueChange={(v) => {
        const o = options.find((x) => String(x.value) === v);
        if (o) onChange(o.value);
      }}
      className={cn(group({ size, tone }), className)}
    >
      {options.map((o) => (
        <RadioGroupPrimitive.Item
          key={String(o.value)}
          value={String(o.value)}
          aria-label={o.swatch ? o.label : undefined}
          className={segment({ size, tone })}
        >
          {o.swatch ? (
            <span className="size-4 rounded-full border border-scrim/20" style={{ background: o.swatch }} />
          ) : (
            <>
              {o.icon}
              {o.label}
            </>
          )}
        </RadioGroupPrimitive.Item>
      ))}
      {children}
    </RadioGroupPrimitive.Root>
  );
}

export { Segmented };
