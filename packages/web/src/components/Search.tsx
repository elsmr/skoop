import { Film, Plus, Tv } from "lucide-react";
import { useEffect, useState } from "react";
import { Poster } from "@/components/Poster";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import type { Title } from "@/model";

type Props = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  titles: Title[];
  onPickTitle: (t: Title) => void;
  // Hand the query to the Add page.
  onAdd: (q: string) => void;
};

const Kind = ({ kind }: { kind: Title["kind"] }) =>
  kind === "show" ? (
    <Tv className="size-3.5 text-muted-foreground" />
  ) : (
    <Film className="size-3.5 text-muted-foreground" />
  );

// ⌘K answers "do I have it?"; the last row hands anything else to Add.
export const Search = ({ open, onOpenChange, titles, onPickTitle, onAdd }: Props) => {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const local = needle
    ? titles.filter((t) => t.title.toLowerCase().includes(needle) || String(t.year ?? "").includes(needle)).slice(0, 8)
    : [];

  useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      shouldFilter={false}
      title="Search"
      description="Your library"
    >
      <CommandInput value={q} onValueChange={setQ} placeholder="Search your library…" />
      <CommandList>
        {needle && local.length === 0 && <CommandEmpty>Not in your library.</CommandEmpty>}
        {local.length > 0 && (
          <CommandGroup heading="In your library">
            {local.map((t) => (
              <CommandItem
                key={t.imdbId}
                value={`lib-${t.imdbId}`}
                onSelect={() => onPickTitle(t)}
                className="gap-3 py-2"
              >
                <div className="w-7 shrink-0">
                  <Poster imdbId={t.imdbId} title={t.title} src={t.poster} className="rounded" />
                </div>
                <div className="min-w-0 flex-1 truncate text-sm">
                  {t.title} {t.year && <span className="text-muted-foreground">({t.year})</span>}
                </div>
                <Kind kind={t.kind} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {local.length > 0 && <CommandSeparator />}
        <CommandGroup>
          <CommandItem value="add" onSelect={() => onAdd(q.trim())} className="gap-3 py-2">
            <Plus className="size-3.5 text-muted-foreground" />
            <span className="truncate text-sm">{needle ? `Add “${q.trim()}”…` : "Add a movie or show…"}</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
};
