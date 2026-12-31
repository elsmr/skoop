import { CircleHelp } from "lucide-react";
import { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from "@skoop/ui";
import { type ReactNode, useId, useRef, useState } from "react";

const CLOSE_MS = 150;

// A (?), or another `icon`, and what it explains. A popover rather than a tooltip so a tap opens
// it too; hover and focus are wired by hand because Radix popovers only click.
export const Help = ({
  label,
  showLabel,
  side,
  icon = <CircleHelp className="size-4" />,
  links = false,
  children,
}: {
  label: string;
  showLabel?: boolean;
  icon?: ReactNode;
  side?: "top" | "bottom";
  // There are links in it: it is put right after the (?), where Tab goes on into it and out again.
  links?: boolean;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const id = useId();
  const [after, setAfter] = useState<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  // Mouse only: on touch the tap would open here and the click would toggle it shut again.
  const enter = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(closing.current);
    setOpen(true);
  };
  // Grace period so the pointer can cross the gap into the content.
  const leave = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    closing.current = setTimeout(() => setOpen(false), CLOSE_MS);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={showLabel ? undefined : label}
          aria-describedby={open ? id : undefined}
          onPointerEnter={enter}
          onPointerLeave={leave}
          // The keyboard's focus only: a press focuses too, and its click would shut it again.
          onFocus={(e) => e.currentTarget.matches(":focus-visible") && setOpen(true)}
          className="relative inline-flex items-center gap-1.5 rounded-md pointer-coarse:after:absolute pointer-coarse:after:-inset-3 text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-foreground"
        >
          {icon} {showLabel && label}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        container={links ? after : undefined}
        aria-label={label}
        collisionPadding={12}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // Closing after a hover would otherwise yank focus from where the person is typing to the trigger.
        onCloseAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={() => content.current?.contains(document.activeElement) && trigger.current?.focus()}
        onPointerEnter={enter}
        onPointerLeave={leave}
        className="px-3 py-2 text-meta"
      >
        {/* Radix would keep Tab going round inside. */}
        <div ref={content} id={id} onKeyDown={(e) => links && e.key === "Tab" && e.stopPropagation()}>
          {children}
        </div>
        <PopoverArrow className="size-2.5 translate-y-[calc(-50%_-_--spacing(0.5))] rotate-45 rounded-xs bg-popover" />
      </PopoverContent>
      {links && <div ref={setAfter} className="contents" />}
    </Popover>
  );
};
