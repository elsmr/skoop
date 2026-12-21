import * as React from "react";
import { Search, X } from "lucide-react";
import { Slot } from "radix-ui";
import { IconButton } from "./button";
import { Icon } from "./icon";
import { Spinner } from "./spinner";
import { cn } from "./utils";

// A run of the query: `mark` highlights it in place (a recognised qualifier), `anchor` is where the autocomplete
// panel hangs from (the word being completed).
type SearchSegment = { text: string; mark?: boolean; anchor?: boolean };

const whole = (text: string): SearchSegment[] => [{ text }];

// A search box whose text can be highlighted where it is typed: `highlight` splits the value into segments, drawn by a
// mirror behind a transparent input that keeps the caret, selection and IME. The input is the child, so a combobox
// (cmdk's Command.Input asChild) can own it; `value` must be what it holds. `autocomplete` is drawn under the anchored
// segment, kept inside the field's width. `busy` swaps the magnifier for a spinner; `onClear` adds a clear button.
function SearchField({
  value,
  highlight = whole,
  busy = false,
  autocomplete,
  onClear,
  clearLabel,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  value: string;
  highlight?: (text: string) => SearchSegment[];
  busy?: boolean;
  autocomplete?: React.ReactNode;
  children: React.ReactElement;
} & ({ onClear: () => void; clearLabel: string } | { onClear?: undefined; clearLabel?: undefined })) {
  const input = React.useRef<HTMLInputElement>(null);
  const text = React.useRef<HTMLDivElement>(null);
  const anchor = React.useRef<HTMLSpanElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = React.useState(0);
  const [left, setLeft] = React.useState(0);
  const segments = highlight(value);
  const anchorAt = segments.findIndex((s) => s.anchor);
  const open = Boolean(autocomplete);
  const sync = () => setScroll(input.current?.scrollLeft ?? 0);
  // Typing scrolls the input before any scroll event; a caret moved from outside (a completion) is heard by onScroll.
  React.useLayoutEffect(sync, [value]);
  React.useLayoutEffect(() => {
    const room = (panel.current?.offsetParent?.clientWidth ?? 0) - (panel.current?.offsetWidth ?? 0);
    const at = (text.current?.offsetLeft ?? 0) + (anchor.current?.offsetLeft ?? 0) - scroll;
    setLeft(Math.max(0, Math.min(at, room)));
  }, [value, scroll, anchorAt, open]);
  return (
    <div
      data-slot="search-field"
      className={cn(
        "relative flex h-12 items-center gap-2.5 rounded-lg bg-background px-3.5 text-field inset-ring-1 inset-ring-input transition-shadow duration-(--duration-fast) focus-within:inset-ring-2 focus-within:inset-ring-ring",
        className,
      )}
      {...props}
    >
      {busy ? (
        <Spinner size="lg" className="text-muted-foreground" />
      ) : (
        <Icon icon={Search} size="lg" className="text-muted-foreground" />
      )}
      <div ref={text} className="relative h-full min-w-0 flex-1">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre"
        >
          <span style={{ transform: `translateX(${-scroll}px)` }}>
            {segments.map((s, i) => (
              <span
                // oxlint-disable-next-line react/no-array-index-key -- segments are positional; two may share a text
                key={i}
                ref={s.anchor ? anchor : undefined}
                className={cn(s.mark && "rounded-xs bg-accent ring-2 ring-accent")}
              >
                {s.text}
              </span>
            ))}
          </span>
        </div>
        <Slot.Root
          ref={input}
          onScroll={sync}
          onSelect={sync}
          className="relative h-full w-full bg-transparent text-transparent caret-foreground outline-none placeholder:text-muted-foreground"
        >
          {children}
        </Slot.Root>
      </div>
      {onClear && value !== "" && (
        <IconButton
          size="sm"
          label={clearLabel}
          className="-mr-1.5 text-muted-foreground"
          onClick={() => {
            onClear();
            input.current?.focus();
          }}
        >
          <X aria-hidden />
        </IconButton>
      )}
      {autocomplete && (
        <div
          ref={panel}
          style={{ left }}
          className="absolute top-full z-(--z-popover) mt-1 max-sm:right-2 max-sm:left-2!"
        >
          {autocomplete}
        </div>
      )}
    </div>
  );
}

export { SearchField, type SearchSegment };
