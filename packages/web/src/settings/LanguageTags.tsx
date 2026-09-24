import { X } from "lucide-react";
import { useId, useState } from "react";
import { Field } from "@/shared/ui/field";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";
import { ISO_639_1, language } from "@/shared/languages";

// Ordered language tags with a type-to-add list of ISO 639-1 names.
export const LanguageTags = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
}) => {
  const id = useId();
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const needle = q.trim().toLowerCase();
  const matches = needle
    ? ISO_639_1.filter(
        (c) => !value.includes(c) && (c.startsWith(needle) || language(c)?.toLowerCase().includes(needle)),
      ).slice(0, 6)
    : [];
  const add = (c: string) => {
    onChange([...value, c]);
    setQ("");
    setCursor(0);
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const pick = matches[cursor];
    const n = matches.length;
    const handled: Record<string, (() => void) | false> = {
      Enter: pick !== undefined && (() => add(pick)),
      ArrowDown: n > 0 && (() => setCursor((i) => (i + 1) % n)),
      ArrowUp: n > 0 && (() => setCursor((i) => (i - 1 + n) % n)),
      Backspace: q === "" && value.length > 0 && (() => onChange(value.slice(0, -1))),
      Escape: q !== "" && (() => setQ("")),
    };
    const run = handled[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  return (
    <Field label={label} htmlFor={id}>
      <div className="relative">
        <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border bg-input/30 px-1.5 py-1 focus-within:ring-2 focus-within:ring-ring">
          {value.map((c) => (
            <span key={c} className="flex h-6 items-center gap-0.5 rounded bg-muted pl-2 pr-0.5 text-xs">
              {language(c) ?? c}
              <button
                type="button"
                aria-label={msg.remove_name({ name: language(c) ?? c })}
                onClick={() => onChange(value.filter((x) => x !== c))}
                className="grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden className="size-3" />
              </button>
            </span>
          ))}
          <input
            id={id}
            value={q}
            onChange={(e) => (setQ(e.target.value), setCursor(0))}
            onKeyDown={onKey}
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            className="h-6 min-w-20 flex-1 bg-transparent px-1 text-sm outline-none"
          />
        </div>
        {matches.length > 0 && (
          <ul
            id={`${id}-list`}
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- the ARIA combobox pattern
            role="listbox"
            className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-md border bg-popover/80 p-1 text-sm shadow-md glass"
          >
            {matches.map((c, i) => (
              <li
                key={c}
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- the ARIA combobox pattern
                role="option"
                aria-selected={i === cursor}
                onMouseDown={(e) => (e.preventDefault(), add(c))}
                onMouseEnter={() => setCursor(i)}
                className={cn("flex cursor-default justify-between rounded px-2 py-1", i === cursor && "bg-accent")}
              >
                {language(c)}
                <span className="text-xs text-muted-foreground">{c}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
};
