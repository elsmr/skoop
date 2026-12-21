import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";
import { Slot } from "radix-ui";
import { Spinner } from "./spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

// A finger needs 44px: on a coarse pointer a button's hit area grows past its
// drawn edge to at least that, both ways.
const HIT =
  "relative pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-1/2";

const WRAPS: ("ghost" | "destructive-ghost")[] = ["ghost", "destructive-ghost"];

const buttonVariants = cva(
  `${HIT} inline-flex shrink-0 items-center justify-center gap-2 rounded-full text-body font-semibold whitespace-nowrap transition-[background-color,box-shadow,color,scale] duration-(--duration-base) ease-(--ease-out) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-97 disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4`,
  {
    variants: {
      variant: {
        // Play, Resume, Show N films.
        default: "bg-primary text-primary-foreground shadow-raised hover:bg-primary/88",
        // The same red as default: the icon and the verb (Remove film) tell them apart, and it belongs in a confirm.
        destructive: "bg-primary text-primary-foreground shadow-raised hover:bg-primary/88",
        // A destructive action among others, before its confirm: red text, no fill.
        "destructive-ghost": "text-destructive hover:bg-destructive/12",
        outline: "ring-1 ring-border ring-inset hover:bg-accent",
        secondary: "bg-secondary text-secondary-foreground hover:bg-foreground/18",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        glass: "bg-scrim/40 text-scrim-foreground glass-sm hover:bg-scrim/65 hover:text-scrim-foreground",
      },
      size: {
        default: "h-9 px-4.5 has-[>svg]:px-4",
        xs: "h-7 gap-1.5 px-3 text-meta has-[>svg]:px-2.5 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8.5 gap-1.5 px-3.5 has-[>svg]:px-3",
        lg: "h-11 px-5.5 has-[>svg]:px-5",
        icon: "size-9",
        "icon-xs": "size-7 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8",
        "icon-lg": "size-11 [&_svg:not([class*='size-'])]:size-5",
      },
    },
    // Text-like variants wrap a label too long for the row; pills stay one line and truncate.
    compoundVariants: [
      { variant: WRAPS, size: "xs", class: "h-auto min-h-7 py-1" },
      { variant: WRAPS, size: "sm", class: "h-auto min-h-8.5 py-1.5" },
      { variant: WRAPS, size: "default", class: "h-auto min-h-9 py-1.5" },
      { variant: WRAPS, size: "lg", class: "h-auto min-h-11 py-2.5" },
      { variant: WRAPS, class: "text-left whitespace-normal" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

// A truncated label shows in full on hover, unless the caller set a title.
const titleIfCut = (e: React.PointerEvent<HTMLButtonElement>) => {
  const label = e.currentTarget.querySelector<HTMLElement>('[data-slot="button-label"]');
  if (label && !e.currentTarget.hasAttribute("data-titled"))
    e.currentTarget.setAttribute("title", label.scrollWidth > label.clientWidth ? (label.textContent ?? "") : "");
};

// `icon` leads the label; `loading` swaps it for a spinner and disables the
// button. Neither applies with `asChild`, whose child brings its own content.
function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  loading = false,
  icon,
  disabled,
  children,
  onPointerEnter,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    loading?: boolean;
    icon?: React.ReactNode;
  }) {
  const classes = cn(buttonVariants({ variant, size, className }));
  if (asChild)
    return (
      <Slot.Root
        data-slot="button"
        data-variant={variant}
        data-size={size}
        className={classes}
        onPointerEnter={onPointerEnter}
        {...props}
      >
        {children}
      </Slot.Root>
    );
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-titled={props.title === undefined ? undefined : true}
      onPointerEnter={(e) => {
        titleIfCut(e);
        onPointerEnter?.(e);
      }}
      {...props}
    >
      {loading ? <Spinner /> : icon}
      {typeof children === "string" || typeof children === "number" ? (
        <span
          data-slot="button-label"
          className={variant === "ghost" || variant === "destructive-ghost" ? undefined : "min-w-0 truncate"}
        >
          {children}
        </span>
      ) : (
        children
      )}
    </button>
  );
}

const ICON_SIZE = { xs: "icon-xs", sm: "icon-sm", default: "icon", lg: "icon-lg" } as const;

// A button that is only an icon, so `label` is required: it is the name read out and, with `tooltip`, the tip shown.
// `loading` swaps the icon for the spinner. Ghost unless told; under a coarse pointer the hit area still grows to 44px. As a menu's trigger it goes inside
// `DropdownMenuTrigger asChild`.
function IconButton({
  label,
  tooltip = false,
  size = "default",
  variant = "ghost",
  loading = false,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size" | "icon" | "aria-label"> & {
  label: string;
  tooltip?: boolean;
  size?: keyof typeof ICON_SIZE;
}) {
  const button = (
    <Button variant={variant} size={ICON_SIZE[size]} aria-label={label} loading={loading} {...props}>
      {loading ? null : children}
    </Button>
  );
  if (!tooltip) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export { Button, buttonVariants, IconButton };
