import * as React from "react";
import { cn, surface } from "./utils";
import { XIcon } from "lucide-react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { PHONE, useMedia } from "./media";

// The trigger a panel drops from, and how a drag closes the sheet (through
// onOpenChange, so only a controlled sheet closes by dragging).
const SheetContext = React.createContext<{ trigger: React.RefObject<HTMLButtonElement | null>; close: () => void }>({
  trigger: { current: null },
  close: () => {},
});

function Sheet({ onOpenChange, ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  const trigger = React.useRef<HTMLButtonElement>(null);
  return (
    <SheetContext.Provider value={{ trigger, close: () => onOpenChange?.(false) }}>
      <SheetPrimitive.Root data-slot="sheet" onOpenChange={onOpenChange} {...props} />
    </SheetContext.Provider>
  );
}

function SheetTrigger(props: Omit<React.ComponentProps<typeof SheetPrimitive.Trigger>, "ref">) {
  const { trigger } = React.useContext(SheetContext);
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" ref={trigger} {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "fixed inset-0 z-(--z-popover) bg-scrim/40 dark:bg-scrim/60 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
        className,
      )}
      {...props}
    />
  );
}

// Opaque raised ink, like every panel: separated from the page by depth, not a border.
const DRAWER =
  "bg-popover text-popover-foreground data-[state=open]:duration-(--duration-page) data-[state=open]:ease-(--ease-drawer) data-[state=closed]:duration-(--duration-base) data-[state=closed]:ease-(--ease-std)";

const SIDE = {
  bottom: cn(
    DRAWER,
    "inset-x-0 bottom-0 max-h-4/5 rounded-t-sheet data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
  ),
  right: cn(
    DRAWER,
    "inset-y-0 right-0 h-full w-3/4 titlebar:top-(--toolbar-h) titlebar:h-auto data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-96",
  ),
  panel: cn(
    surface,
    "origin-top-right data-[state=open]:duration-(--duration-base) data-[state=open]:ease-(--ease-out) data-[state=open]:fade-in-0 data-[state=open]:zoom-in-98 data-[state=open]:slide-in-from-top-2 data-[state=closed]:duration-(--duration-fast) data-[state=closed]:ease-(--ease-emph-acc) data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97",
  ),
};

// Under reduced motion every side fades in place.
const STILL =
  "motion-reduce:data-[state=open]:[--tw-enter-scale:1] motion-reduce:data-[state=closed]:[--tw-exit-scale:1] motion-reduce:data-[state=open]:duration-(--duration-base) motion-reduce:data-[state=open]:fade-in-0 motion-reduce:data-[state=open]:[--tw-enter-translate-x:0] motion-reduce:data-[state=open]:[--tw-enter-translate-y:0] motion-reduce:data-[state=closed]:duration-(--duration-base) motion-reduce:data-[state=closed]:fade-out-0 motion-reduce:data-[state=closed]:[--tw-exit-translate-x:0] motion-reduce:data-[state=closed]:[--tw-exit-translate-y:0]"; // token-exempt: resets the enter/exit animation

// Under the trigger, right edges aligned, kept on screen. `right` is a
// percentage of the viewport, so the scrollbar the modal hides moves nothing.
const usePlace = (on: boolean, trigger: React.RefObject<HTMLElement | null>) => {
  const [place, setPlace] = React.useState<React.CSSProperties>();
  React.useLayoutEffect(() => {
    const el = trigger.current;
    if (!on || !el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setPlace({
        top: `calc(${r.bottom}px + var(--space-xs))`,
        right: `calc(100% - ${r.right}px)`,
        maxWidth: `calc(${r.right}px - var(--space-md))`,
        maxHeight: `calc(100dvh - ${r.bottom}px - var(--space-xl))`,
      });
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [on, trigger]);
  return place;
};

// The sheet follows the finger and closes on a flick (over 0.4 px/ms) or once
// dragged a quarter of its height; otherwise it springs back. The close
// animation starts from wherever the drag left it.
const sheetOf = (e: React.PointerEvent) => e.currentTarget.closest<HTMLElement>('[data-slot="sheet-content"]');
const useDragToClose = (close: () => void) => {
  const from = React.useRef<{ y: number; at: number }>(undefined);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      from.current = { y: e.clientY, at: e.timeStamp };
      e.currentTarget.setPointerCapture(e.pointerId);
      const el = sheetOf(e);
      if (el) el.style.transition = "none";
    },
    onPointerMove: (e: React.PointerEvent) => {
      const el = sheetOf(e);
      if (!from.current || !el) return;
      const dy = e.clientY - from.current.y;
      el.style.transform = `translateY(${dy > 0 ? dy : dy / 4}px)`;
    },
    onPointerUp: (e: React.PointerEvent) => {
      const start = from.current;
      const el = sheetOf(e);
      from.current = undefined;
      if (!start || !el) return;
      const dy = e.clientY - start.y;
      if (dy / Math.max(1, e.timeStamp - start.at) > 0.4 || dy >= el.offsetHeight / 4) return close();
      el.style.transition = "transform var(--duration-page) var(--ease-drawer)";
      el.style.transform = "";
    },
  };
};

// `auto`: a bottom sheet on a phone; wider, a right sheet, or with `anchored`
// a panel that drops from the trigger with nothing dimmed behind it. Without a
// trigger (opened by route), the className places the panel.
function SheetContent({
  className,
  style,
  children,
  side = "auto",
  anchored = false,
  showCloseButton = true,
  closeLabel,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "auto" | "bottom" | "right" | "panel";
  anchored?: boolean;
} & ({ showCloseButton?: true; closeLabel: string } | { showCloseButton: false; closeLabel?: undefined })) {
  const { trigger, close } = React.useContext(SheetContext);
  const phone = useMedia(PHONE);
  const at = side !== "auto" ? side : phone ? "bottom" : anchored ? "panel" : "right";
  const place = usePlace(at === "panel", trigger);
  const drag = useDragToClose(close);
  return (
    <SheetPortal>
      {at !== "panel" && <SheetOverlay />}
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          "fixed z-(--z-popover) flex flex-col gap-4 shadow-float data-[state=closed]:animate-out data-[state=open]:animate-in",
          SIDE[at],
          STILL,
          className,
        )}
        style={{ ...place, ...style }}
        {...props}
      >
        {at === "bottom" && (
          <div {...drag} aria-hidden className="flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-1">
            <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
          </div>
        )}
        {children}
        {showCloseButton && at !== "panel" && (
          <SheetPrimitive.Close className="absolute top-3 right-3 grid size-8 place-items-center rounded-full text-muted-foreground transition-colors outline-none after:absolute after:-inset-1.5 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none">
            <XIcon aria-hidden className="size-4" />
            <span className="sr-only">{closeLabel}</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("flex flex-col gap-1.5 p-4", className)} {...props} />;
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-footer" className={cn("mt-auto flex flex-col gap-2 p-4", className)} {...props} />;
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-semibold text-foreground", className)}
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-body text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Sheet, SheetTrigger, SheetClose, SheetContent, SheetHeader, SheetFooter, SheetTitle, SheetDescription };
