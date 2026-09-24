import { Film, Play, Plus, Tv } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Poster } from "@/shared/Poster";
import { Kbd } from "@/shared/Shortcuts";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/shared/ui/command";
import { hint, MAC, SHORTCUTS, type ShortcutId } from "@/keys";
import { NO_FILTERS, view } from "@/library/filters";
import { type Title } from "@/library/model";
import { m as msg } from "@/paraglide/messages";

type Props = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  titles: Title[];
  // What the home page's Continue watching row shows; fallback is what arrived last.
  resume: Title[];
  // The app's shortcut handlers; rows for them are derived from SHORTCUTS.
  actions: Partial<Record<ShortcutId, () => void>>;
  onPickTitle: (t: Title) => void;
  onPlay: (t: Title) => void;
  // Hand the query to the Add page.
  onAdd: (q: string) => void;
};

const HEADING = { go: msg.go_to, act: msg.help } as const;

const Kind = ({ kind }: { kind: Title["kind"] }) =>
  kind === "series" ? (
    <Tv className="size-3.5 text-muted-foreground" />
  ) : (
    <Film className="size-3.5 text-muted-foreground" />
  );

const Row = ({ t, keys }: { t: Title; keys?: React.ReactNode }) => (
  <>
    <div className="w-7 shrink-0">
      <Poster imdbId={t.imdbId} title={t.title} src={t.poster} className="rounded" />
    </div>
    <div className="min-w-0 flex-1 truncate text-sm">
      {t.title} {t.year && <span className="text-muted-foreground">({t.year})</span>}
    </div>
    {keys}
    <Kind kind={t.kind} />
  </>
);

// ⌘K answers "do I have it?"; empty, it offers what to pick up and where to
// go. The last row hands anything else to Add.
export const Search = ({ open, onOpenChange, titles, resume, actions, onPickTitle, onPlay, onAdd }: Props) => {
  const [q, setQ] = useState("");
  // cmdk's onSelect has no event; the input sees the modifier before Enter reaches it.
  const mod = useRef(false);
  const needle = q.trim().toLowerCase();
  const local = needle
    ? titles.filter((t) => t.title.toLowerCase().includes(needle) || String(t.year ?? "").includes(needle)).slice(0, 8)
    : [];
  const pickUp = needle ? [] : resume.slice(0, 4);
  const recent = useMemo(() => view(titles, "all", NO_FILTERS, "added", "").slice(0, 4), [titles]);
  const added = needle || pickUp.length ? [] : recent;
  const commands = SHORTCUTS.filter(
    (s) =>
      s.group !== "find" &&
      !s.id.startsWith("toggle") &&
      actions[s.id] !== undefined &&
      (!needle || s.label().toLowerCase().includes(needle)),
  );
  const run = (id: ShortcutId) => {
    onOpenChange(false);
    actions[id]?.();
  };

  // Closed, however it closes, the next open starts empty.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setQ("");
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      shouldFilter={false}
      title={msg.search()}
      description={msg.your_library()}
    >
      <CommandInput
        value={q}
        onValueChange={setQ}
        placeholder={msg.search_your_library_ellipsis()}
        onKeyDown={(e) => (mod.current = e.metaKey || e.ctrlKey)}
        onKeyUp={(e) => (mod.current = e.metaKey || e.ctrlKey)}
      />
      <CommandList className="max-h-[70vh]">
        {needle && local.length === 0 && commands.length === 0 && (
          <CommandEmpty>{msg.not_in_your_library()}</CommandEmpty>
        )}
        {pickUp.length > 0 && (
          <CommandGroup heading={msg.continue_watching()}>
            {pickUp.map((t) => (
              <CommandItem
                key={t.imdbId}
                value={`resume-${t.imdbId}`}
                onSelect={() => (mod.current ? onPlay(t) : onPickTitle(t))}
                className="gap-3 py-2"
              >
                <Row
                  t={t}
                  keys={
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <Play className="size-3" />
                      <Kbd>{MAC ? "⌘↵" : "Ctrl ↵"}</Kbd>
                    </span>
                  }
                />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {added.length > 0 && (
          <CommandGroup heading={msg.recently_added()}>
            {added.map((t) => (
              <CommandItem
                key={t.imdbId}
                value={`recent-${t.imdbId}`}
                onSelect={() => onPickTitle(t)}
                className="gap-3 py-2"
              >
                <Row t={t} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {local.length > 0 && (
          <CommandGroup heading={msg.in_your_library()}>
            {local.map((t) => (
              <CommandItem
                key={t.imdbId}
                value={`lib-${t.imdbId}`}
                onSelect={() => onPickTitle(t)}
                className="gap-3 py-2"
              >
                <Row t={t} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {(["go", "act"] as const).map((g) => {
          const rows = commands.filter((s) => s.group === g);
          return (
            rows.length > 0 && (
              <CommandGroup key={g} heading={HEADING[g]()}>
                {rows.map((s) => (
                  <CommandItem key={s.id} value={s.id} onSelect={() => run(s.id)} className="gap-3 py-2">
                    <span className="flex-1 truncate text-sm">{s.label()}</span>
                    <Kbd>{hint(s.id)}</Kbd>
                  </CommandItem>
                ))}
              </CommandGroup>
            )
          );
        })}
        {(local.length > 0 || pickUp.length > 0 || added.length > 0 || commands.length > 0) && <CommandSeparator />}
        <CommandGroup>
          <CommandItem value="add" onSelect={() => onAdd(q.trim())} className="gap-3 py-2">
            <Plus className="size-3.5 text-muted-foreground" />
            <span className="flex-1 truncate text-sm">
              {needle ? msg.add_query({ query: q.trim() }) : msg.add_a_movie_or_series_ellipsis()}
            </span>
            {!needle && <Kbd>{hint("add")}</Kbd>}
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
};
