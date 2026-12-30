import { X } from "lucide-react";
import { useId, useState } from "react";
import { Field, cn, surface } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { ISO_639_1, language } from "@/shared/languages";

type Props = { value: string[]; onChange: (v: string[]) => void };

export const LanguageTags = ({ label, ...input }: Props & { label: string }) => {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <LanguageInput id={id} {...input} />
    </Field>
  );
};

// Ordered language tags with a type-to-add list of ISO 639-1 names.
export const LanguageInput = ({ id, value, onChange, disabled }: Props & { id: string; disabled?: boolean }) => {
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
    <div className="relative">
      <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border bg-input/30 px-1.5 py-1 focus-within:ring-2 focus-within:ring-ring">
        {value.map((c) => (
          <span key={c} className="flex h-6 items-center gap-0.5 rounded-sm bg-muted pl-2 text-2xs">
            {language(c) ?? c}
            <button
              type="button"
              disabled={disabled}
              aria-label={msg.remove_name({ name: language(c) ?? c })}
              onClick={() => onChange(value.filter((x) => x !== c))}
              className="relative grid size-6 place-items-center rounded-sm text-muted-foreground after:absolute after:-inset-2.5 hover:text-foreground"
            >
              <X aria-hidden className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={q}
          disabled={disabled}
          onChange={(e) => (setQ(e.target.value), setCursor(0))}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          className="h-6 min-w-20 flex-1 bg-transparent px-1 text-body outline-none pointer-coarse:text-field"
        />
      </div>
      {matches.length > 0 && (
        <ul
          id={`${id}-list`}
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- the ARIA combobox pattern
          role="listbox"
          className={cn(surface, "absolute inset-x-0 top-full z-(--z-popover) mt-1 overflow-hidden p-1 text-body")}
        >
          {matches.map((c, i) => (
            <li
              key={c}
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- the ARIA combobox pattern
              role="option"
              aria-selected={i === cursor}
              onMouseDown={(e) => (e.preventDefault(), add(c))}
              onMouseEnter={() => setCursor(i)}
              className={cn("flex cursor-default justify-between rounded-sm px-2 py-1", i === cursor && "bg-accent")}
            >
              {language(c)}
              <span className="text-2xs text-muted-foreground">{c}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
