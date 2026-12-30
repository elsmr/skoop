import { CommandPrimitive, Popover, PopoverAnchor, PopoverContent, CommandItem, CommandList } from "@skoop/ui";
import { Folder, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { m as msg } from "@/paraglide/messages";
import { roots } from "@/api/settings";

// An absolute folder path, with the daemon's matching folders offered as it
// is typed and a note when the folder is not there yet (Save creates it).
// cmdk gives the arrow keys and Enter; the list lives in a popover under the
// field so the field itself stays a plain text input.
const DEBOUNCE_MS = 150;

// cmdk has the field name a list that is always open; it is only there while the popover is.
const CLOSED = { "aria-expanded": false, "aria-controls": undefined, "aria-activedescendant": undefined };

// cmdk owns the input's id, so the name comes by aria-label.
export const PathInput = ({
  label,
  value,
  onChange,
  readOnly,
  placeholder = "/media/Movies",
  describedBy,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  describedBy?: string;
}) => {
  const [dirs, setDirs] = useState<string[]>([]);
  const [exists, setExists] = useState(true);
  const [focused, setFocused] = useState(false);
  // AbsolutePath's test in @skoop/contract, which this bundle does not import (valibot).
  const absolute = /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(value);
  useEffect(() => {
    if (readOnly || !absolute) return;
    const t = setTimeout(() => {
      void roots.dirs(value).map((d) => {
        setDirs(d.dirs.filter((x) => x !== value));
        setExists(d.exists);
      });
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [value, absolute, readOnly]);
  const open = focused && !readOnly && dirs.length > 0;
  return (
    <CommandPrimitive shouldFilter={false} loop className="min-w-0 flex-1">
      <Popover open={open}>
        <PopoverAnchor asChild>
          <CommandPrimitive.Input
            aria-label={label}
            aria-describedby={describedBy}
            value={value}
            onValueChange={onChange}
            readOnly={readOnly}
            spellCheck={false}
            autoComplete="off"
            placeholder={placeholder}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            asChild
          >
            <input
              {...(open ? undefined : CLOSED)}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 font-mono text-meta shadow-sm pointer-coarse:text-field outline-none placeholder:text-muted-foreground read-only:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/30"
            />
          </CommandPrimitive.Input>
        </PopoverAnchor>
        <PopoverContent
          side="bottom"
          align="start"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          sideOffset={4}
          className="w-(--radix-popover-trigger-width) min-w-64 p-1"
        >
          <CommandList>
            {dirs.map((d) => (
              <CommandItem
                key={d}
                value={d}
                // Trailing slash: the next listing is this folder's children.
                onMouseDown={(e) => e.preventDefault()}
                onSelect={() => onChange(`${d}/`)}
                className="font-mono text-meta"
              >
                <Folder /> {d}
              </CommandItem>
            ))}
          </CommandList>
        </PopoverContent>
      </Popover>
      {!readOnly && absolute && !exists && (
        <p className="mt-1 flex items-center gap-1 text-2xs text-warning">
          <TriangleAlert className="size-3" /> {msg.path_will_be_created()}
        </p>
      )}
    </CommandPrimitive>
  );
};
