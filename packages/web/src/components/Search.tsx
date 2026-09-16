import { Film, Plus, Tv } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type SearchHit } from "@/api";
import { Poster } from "@/components/Poster";
import { Badge } from "@/components/ui/badge";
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
  // `a`: only look for things to add.
  addOnly?: boolean;
  onPickTitle: (t: Title) => void;
  onPick: (hit: SearchHit) => void;
};

const Kind = ({ kind }: { kind: Title["kind"] }) =>
  kind === "show" ? (
    <Tv className="size-3.5 text-muted-foreground" />
  ) : (
    <Film className="size-3.5 text-muted-foreground" />
  );

// ⌘K: one box for both questions — "do I have it?" (your library, instantly)
// and "can I get it?" (metadata search, after a pause). Either answer opens
// the title, where Get and Auto-download live.
export const Search = ({ open, onOpenChange, titles, addOnly, onPickTitle, onPick }: Props) => {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const needle = q.trim().toLowerCase();
  const local =
    needle && !addOnly
      ? titles
          .filter((t) => t.title.toLowerCase().includes(needle) || String(t.year ?? "").includes(needle))
          .slice(0, 6)
      : [];
  const have = new Set(titles.map((t) => t.imdbId));

  useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  useEffect(() => {
    if (needle.length < 2) {
      setHits(undefined);
      setBusy(false);
      return;
    }
    setBusy(true);
    const t = setTimeout(() => {
      void api.search(q).then((r) => {
        setBusy(false);
        setHits(r.ok ? r.data.filter((h) => !have.has(h.imdbId)).slice(0, 10) : []);
      });
    }, 350);
    return () => clearTimeout(t);
    // `have` derives from titles; re-running on every snapshot would refetch needlessly.
  }, [q, needle.length]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      shouldFilter={false}
      title={addOnly ? "Add a title" : "Search"}
      description={addOnly ? "Movies and shows to download" : "Your library, and titles to add"}
    >
      <CommandInput
        value={q}
        onValueChange={setQ}
        placeholder={addOnly ? "Find a movie or show to add…" : "Search your library, or something to add…"}
      />
      <CommandList>
        {needle && local.length === 0 && hits?.length === 0 && !busy && <CommandEmpty>Nothing found.</CommandEmpty>}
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
        {needle.length >= 2 && (
          <>
            {local.length > 0 && <CommandSeparator />}
            <CommandGroup heading={busy && !hits ? "Searching…" : "Add"}>
              {hits?.map((h) => (
                <CommandItem key={h.imdbId} value={`add-${h.imdbId}`} onSelect={() => onPick(h)} className="gap-3 py-2">
                  <div className="w-7 shrink-0">
                    <Poster imdbId={h.imdbId} title={h.title} src={h.poster} className="rounded" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">
                      {h.title} {h.year && <span className="text-muted-foreground">({h.year})</span>}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{h.overview}</div>
                  </div>
                  <Kind kind={h.kind} />
                  {h.inLibrary ? (
                    <Badge variant="secondary">in library</Badge>
                  ) : (
                    <Plus className="size-3.5 text-muted-foreground" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
};
