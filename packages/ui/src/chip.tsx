import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";
import { Slot } from "radix-ui";

const chipVariants = cva(
  "inline-flex shrink-0 items-center gap-1.5 rounded-full font-medium whitespace-nowrap outline-none transition-[background-color,box-shadow,color,scale] duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:scale-97 disabled:pointer-events-none disabled:opacity-35",
  {
    variants: {
      variant: {
        // Over the page: a filter, a genre.
        outline:
          "bg-accent hover:bg-foreground/18 aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90",
        // One of a row of siblings, like the seasons of a show.
        ghost:
          "text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground",
      },
      size: {
        sm: "h-8.5 px-3 text-meta",
        md: "h-10 px-4 text-body",
      },
    },
    defaultVariants: { variant: "outline", size: "sm" },
  },
);

// A toggle when `pressed` is set; "exclude" is the third state of a filter
// that can also rule a value out. With `asChild` it is a link and `count`
// follows the child's own text.
function Chip({
  className,
  variant,
  size,
  pressed,
  count,
  asChild = false,
  children,
  ...props
}: Omit<React.ComponentProps<"button">, "aria-pressed"> &
  VariantProps<typeof chipVariants> & {
    pressed?: boolean | "exclude";
    count?: number;
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="chip"
      type={asChild ? undefined : "button"}
      aria-pressed={pressed === "exclude" ? "mixed" : pressed}
      className={cn(
        chipVariants({ variant, size }),
        pressed === "exclude" &&
          "bg-transparent text-foreground line-through ring-1 ring-input ring-inset hover:bg-accent",
        className,
      )}
      {...props}
    >
      <Slot.Slottable>{children}</Slot.Slottable>
      {count !== undefined && (
        <span className={cn("text-2xs tabular-nums text-muted-foreground", pressed === true && "text-background/60")}>
          {count}
        </span>
      )}
    </Comp>
  );
}

export { Chip };
