import {
  CommandPrimitive,
  Button,
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogTitle,
  EmptyState,
  Kbd,
  KbdCombo,
  MediaRow,
  SearchField,
  cn,
  surface,
} from "@skoop/ui";
import { ListFilter, Play, SearchX } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { can } from "@/auth/session";
import { CatalogueActions, useCatalogue, usePlayNow } from "@/add/Add";
import { Poster } from "@/shared/Poster";
import { hint, MAC, SHORTCUTS, type ShortcutId } from "@/keys";
import { facets, NO_FILTERS, view } from "@/library/filters";
import { artOf, metaOf } from "@/library/card";
import { type Title } from "@/library/model";
import { parseTokens, shelfPath, type Suggestion, suggest } from "@/library/tokens";
import { m as msg } from "@/paraglide/messages";
import { useWatch } from "@/api/watch";
import { parseLibrary } from "@/routes";
import { type Seed, seedOf } from "@/title/seed";

// How the field was opened: by keyboard it appears at once, by click it pops.
export type SearchOpen = { by: "key" | "click"; q?: string };

type Props = {
  open: SearchOpen | undefined;
  onClose: () => void;
  titles: Title[];
  // What the home page's Continue watching row shows; fallback is what arrived last.
  resume: Title[];
  // The app's shortcut handlers; Go to rows for them are derived from SHORTCUTS.
  actions: Partial<Record<ShortcutId, () => void>>;
  onOpen: (imdbId: string, seed: Seed) => void;
  onPlay: (t: Title) => void;
};

// Qualifiers that show what the field can do; they are the parser's keys, so they stay English.
const TRY = ["genre:", "decade:", "cast:", "is:unwatched"];

// A listbox holds only options, so a row's buttons sit beside its option,
// inside its highlight, and are for pointers only: the keyboard has ⌘↵. A
// press keeps focus in the field.
const Row = ({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) => (
  <div className="flex items-center rounded-lg has-[[data-selected=true]]:bg-accent">
    {children}
    {actions && (
      <div aria-hidden className="shrink-0 pr-2.5" onMouseDown={(e) => e.preventDefault()}>
        {actions}
      </div>
    )}
  </div>
);

const ITEM = "gap-3 rounded-lg px-2.5 py-2";
const ROW_ITEM = cn(ITEM, "min-w-0 flex-1 data-[selected=true]:bg-transparent");
const PLAY_KEYS = MAC ? "⌘↵" : "Ctrl ↵";
const SUGGEST_WIDTH = 320;

// The query split where its qualifiers start and end, and where the word being completed starts.
const pieces = (q: string, spans: { from: number; to: number }[], at: number | undefined) => {
  const cuts = [...new Set([0, ...spans.flatMap((x) => [x.from, x.to]), ...(at === undefined ? [] : [at]), q.length])];
  return cuts
    .toSorted((a, b) => a - b)
    .flatMap((from, i, all) => {
      const to = all[i + 1];
      return to === undefined || to === from
        ? []
        : [{ from, text: q.slice(from, to), hi: spans.some((x) => x.from <= from && to <= x.to) }];
    });
};

// One field for three jobs: titles you have, titles to add, and filters.
// Filter words become chips and the top row opens the shelf with them.
const Field = ({
  initial,
  onLeave,
  titles,
  resume,
  actions,
  onOpen,
  onPlay,
  onEscape,
}: Omit<Props, "open" | "onClose"> & {
  initial: string;
  onLeave: () => void;
  // Gets what Esc does first: close the suggestions, true when there were any.
  onEscape: (close: () => boolean) => void;
}) => {
  const [, navigate] = useLocation();
  const [q, setQ] = useState(initial);
  const [caret, setCaret] = useState(initial.length);
  // Where a completion leaves the caret, once the field holds the new text.
  const caretTo = useRef<number>(undefined);
  // cmdk's onSelect has no event; the input sees the modifier before Enter reaches it.
  const mod = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const lib = useMemo(() => facets(titles), [titles]);
  const tokens = useMemo(() => parseTokens(q, lib), [q, lib]);
  const filtered = tokens.used.length > 0;
  const shelf = filtered ? shelfPath(tokens) : undefined;
  const needle = tokens.rest.trim().toLowerCase();
  const allowed = can("downloads:write");
  const catalogue = useCatalogue(tokens.rest.trim(), tokens.tab, allowed);
  const watch = useWatch((x) => x.watch);
  const [playing, playNow] = usePlayNow(onLeave);

  // Suggestions for the word at the caret; Esc closes them until the text or the caret moves.
  const suggestions = useMemo(() => suggest(q, caret, titles, lib, watch), [q, caret, titles, lib, watch]);
  const here = `${caret}|${q}`;
  const [closedAt, setClosedAt] = useState<string>();
  const open = closedAt === here ? undefined : suggestions;
  const [pick, setPick] = useState({ at: "", i: 0 });
  const active = pick.at === here ? pick.i : 0;
  const listId = useId();
  useLayoutEffect(() => {
    onEscape(() => {
      if (!open) return false;
      setClosedAt(here);
      return true;
    });
  });
  const put = (next: string, at: number) => {
    setQ(next);
    setCaret(at);
    caretTo.current = at;
  };
  useLayoutEffect(() => {
    const at = caretTo.current;
    if (at === undefined || !input.current) return;
    caretTo.current = undefined;
    input.current.setSelectionRange(at, at);
  }, [q]);
  // A key is followed by its value; a value by the next word.
  const complete = (s: Suggestion) => {
    if (!open) return;
    const text = s.insert.endsWith(":") ? s.insert : `${s.insert} `;
    put(q.slice(0, open.from) + text + q.slice(open.to).replace(/^ /, ""), open.from + text.length);
  };
  const onSuggestKey = (e: React.KeyboardEvent) => {
    if (!open) return;
    const n = open.items.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setPick({ at: here, i: (active + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
    } else if ((e.key === "Tab" && !e.shiftKey) || (e.key === "Enter" && !e.metaKey && !e.ctrlKey)) {
      // Not the results' Enter nor the dialog's Tab trap.
      e.preventDefault();
      e.stopPropagation();
      const s = open.items[active];
      if (s) complete(s);
    }
  };

  // Through the shelf's own parser, so the rows are what the shelf will show.
  const matched = useMemo(() => {
    if (shelf) {
      const [path = "", search = ""] = shelf.split("?");
      const l = parseLibrary(path, search);
      return view(titles, l.tab, l.f, l.sort, l.q, watch);
    }
    return needle
      ? titles.filter((t) => t.title.toLowerCase().includes(needle) || String(t.year ?? "").includes(needle))
      : [];
  }, [shelf, needle, titles, watch]);
  const recent = useMemo(() => view(titles, "all", NO_FILTERS, "added", "").slice(0, 4), [titles]);
  const library = q.trim() ? matched.slice(0, 6) : resume.length ? resume.slice(0, 4) : recent;
  const libraryHeading = q.trim()
    ? msg.in_your_library()
    : resume.length
      ? msg.continue_watching()
      : msg.recently_added();
  const owned = new Set(titles.map((t) => t.imdbId));
  const toAdd = catalogue.hits?.filter((h) => !h.inLibrary && !owned.has(h.imdbId)) ?? [];
  const commands =
    needle && !filtered
      ? SHORTCUTS.filter(
          (s) =>
            s.group !== "find" &&
            !s.id.startsWith("toggle") &&
            actions[s.id] !== undefined &&
            s.label().toLowerCase().includes(needle),
        )
      : [];
  const nothing =
    q.trim() !== "" && !filtered && !tokens.pending && library.length + toAdd.length + commands.length === 0;
  const shelfName =
    tokens.tab === "movie" ? msg.movies() : tokens.tab === "series" ? msg.series() : msg.search_everything();

  const go = (to: string) => {
    onLeave();
    navigate(to);
  };
  const run = (id: ShortcutId) => {
    onLeave();
    actions[id]?.();
  };

  return (
    <>
      <SearchField
        value={q}
        busy={catalogue.busy}
        onClear={() => put("", 0)}
        clearLabel={msg.clear_search()}
        highlight={(v) =>
          pieces(v, tokens.spans, open?.from).map((p) => ({ text: p.text, mark: p.hi, anchor: p.from === open?.from }))
        }
        autocomplete={
          open && (
            <ul
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- the ARIA combobox pattern
              role="listbox"
              id={listId}
              aria-label={msg.search_suggestions()}
              data-suggest
              style={{ width: SUGGEST_WIDTH }}
              className={cn(surface, "max-h-72 overflow-y-auto p-1 max-sm:w-auto!")}
            >
              {open.items.map((s, i) => (
                <li
                  key={s.insert}
                  id={`${listId}-${i}`}
                  // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- the ARIA combobox pattern
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    complete(s);
                  }}
                  onMouseEnter={() => setPick({ at: here, i })}
                  className="flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5 text-body aria-selected:bg-accent max-sm:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {s.insert}
                    {s.label && !s.insert.includes(s.label) && (
                      <span className="text-muted-foreground"> · {s.label}</span>
                    )}
                  </span>
                  {s.count !== undefined && (
                    <span className="text-2xs text-muted-foreground tabular-nums">{s.count}</span>
                  )}
                </li>
              ))}
            </ul>
          )
        }
        className="m-3"
      >
        <CommandPrimitive.Input value={q} onValueChange={setQ} asChild>
          <input
            ref={input}
            placeholder={allowed ? msg.search_placeholder() : msg.search_placeholder_viewer()}
            onKeyDown={(e) => {
              mod.current = e.metaKey || e.ctrlKey;
              onSuggestKey(e);
            }}
            onKeyUp={(e) => (mod.current = e.metaKey || e.ctrlKey)}
            onInput={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            // While suggestions are open the field drives them, not the results.
            {...(open && { "aria-controls": listId, "aria-activedescendant": `${listId}-${active}` })}
          />
        </CommandPrimitive.Input>
      </SearchField>
      {!q.trim() && (
        <div className="flex flex-wrap items-center gap-x-3 px-4 pt-2 text-2xs text-muted-foreground sm:px-4.5">
          <span>{msg.search_try()}</span>
          {TRY.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                input.current?.focus();
                put(k.endsWith(":") ? k : `${k} `, k.length + (k.endsWith(":") ? 0 : 1));
              }}
              className="rounded-sm transition-colors hover:text-foreground"
            >
              {k}
            </button>
          ))}
        </div>
      )}
      <CommandList className="max-h-none min-h-0 flex-1 p-1.5">
        {shelf && (
          <CommandGroup heading={msg.search_filter()}>
            <CommandItem value={`shelf ${shelf}`} onSelect={() => go(shelf)} className={ITEM}>
              <ListFilter aria-hidden className="mx-1 size-4" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-body">
                  {[
                    shelfName,
                    ...tokens.params.map((t) => t.label),
                    ...(needle ? [`“${tokens.rest.trim()}”`] : []),
                  ].join(" · ")}
                </div>
                <div className="truncate text-meta text-muted-foreground">
                  {msg.search_filter_count({ count: matched.length })}
                </div>
              </div>
              <Kbd>↵</Kbd>
            </CommandItem>
          </CommandGroup>
        )}
        {library.length > 0 && (
          <CommandGroup heading={libraryHeading}>
            {library.map((t) => (
              <Row
                key={t.imdbId}
                actions={
                  t.onDisk && (
                    <Button
                      size="xs"
                      variant="secondary"
                      tabIndex={-1}
                      icon={<Play />}
                      title={PLAY_KEYS}
                      onClick={() => onPlay(t)}
                    >
                      {msg.play()}
                    </Button>
                  )
                }
              >
                <CommandItem
                  value={`lib ${t.imdbId}`}
                  onSelect={() => (mod.current ? onPlay(t) : onOpen(t.imdbId, seedOf(t)))}
                  className={ROW_ITEM}
                >
                  <MediaRow
                    thumb={<Poster imdbId={t.imdbId} title="" src={artOf(t)} className="aspect-video rounded-sm" />}
                    title={t.title}
                    meta={metaOf(t).join(" · ")}
                  />
                </CommandItem>
              </Row>
            ))}
          </CommandGroup>
        )}
        {toAdd.length > 0 && (
          <CommandGroup heading={msg.search_add_to_library()}>
            {toAdd.map((h) => (
              <Row
                key={h.imdbId}
                actions={
                  <CatalogueActions
                    h={h}
                    streams={catalogue.streams}
                    playing={playing === h.imdbId}
                    onPlayNow={() => playNow(h.imdbId)}
                    onAdded={() => input.current?.focus()}
                  />
                }
              >
                <CommandItem
                  value={`cat ${h.imdbId}`}
                  onSelect={() => (mod.current && catalogue.streams ? playNow(h.imdbId) : onOpen(h.imdbId, seedOf(h)))}
                  className={ROW_ITEM}
                >
                  <MediaRow
                    thumb={
                      <Poster
                        imdbId={h.imdbId}
                        title=""
                        src={artOf({ poster: h.poster, item: h })}
                        className="aspect-video rounded-sm"
                      />
                    }
                    title={h.title}
                    meta={metaOf({ kind: h.kind, year: h.year, item: h }).join(" · ")}
                  />
                </CommandItem>
              </Row>
            ))}
          </CommandGroup>
        )}
        {commands.length > 0 && (
          <CommandGroup heading={msg.go_to()}>
            {commands.map((s) => (
              <CommandItem key={s.id} value={s.id} onSelect={() => run(s.id)} className={ITEM}>
                <span className="flex-1 truncate text-body">{s.label()}</span>
                <KbdCombo keys={hint(s.id)} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      {/* Outside the list: a listbox holds only options. */}
      {nothing && !catalogue.busy && (
        <EmptyState
          size="sm"
          icon={<SearchX />}
          title={allowed ? msg.search_nothing({ query: q.trim() }) : msg.search_nothing_viewer({ query: q.trim() })}
        />
      )}
      <div
        aria-hidden
        className="flex gap-3.5 border-t px-4 py-2 text-2xs text-muted-foreground [@media(hover:none)]:hidden"
      >
        <span>{msg.search_hint_move()}</span>
        <span>{msg.search_hint_open()}</span>
        <span>{msg.search_hint_qualifier()}</span>
        <span>{msg.a11y_search_hint_play({ keys: PLAY_KEYS })}</span>
        <span>{msg.search_hint_close()}</span>
        <span className="ml-auto">{msg.search_anywhere({ keys: `/ · ${hint("search").join(MAC ? "" : " ")}` })}</span>
      </div>
    </>
  );
};

export const Search = ({ open, onClose, onOpen, onPlay, ...rest }: Props) => {
  const escape = useRef<() => boolean>(() => false);
  // The last way it opened, kept while it animates out.
  const [last, setLast] = useState(open);
  if (open && open !== last) setLast(open);
  // Dismissed, focus goes back to what opened it; there is no Radix trigger
  // to do that. Left for a title, the shelf or the player, that page owns focus.
  const invoker = useRef<HTMLElement>(null);
  const left = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    invoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    left.current = false;
  }, [open]);
  const away =
    <A extends unknown[]>(f: (...a: A) => void) =>
    (...a: A) => {
      left.current = true;
      f(...a);
    };
  return (
    <Dialog open={open !== undefined} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        closeLabel={msg.close()}
        aria-describedby={undefined}
        onEscapeKeyDown={(e) => {
          if (escape.current()) e.preventDefault();
        }}
        onCloseAutoFocus={(e) => {
          if (left.current || !invoker.current?.isConnected) return;
          e.preventDefault();
          invoker.current.focus();
        }}
        className={cn(
          surface,
          "top-[9vh] flex max-h-[78vh] translate-y-0 flex-col gap-0 overflow-hidden has-[[data-suggest]]:overflow-visible rounded-xl p-0 sm:max-w-170 [&>[data-slot=dialog-close]]:sm:hidden",
          // A phone gets the whole screen, rising from the bottom.
          "max-sm:inset-0 max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:rounded-none max-sm:border-0 max-sm:pt-8 max-sm:data-[state=open]:slide-in-from-bottom max-sm:data-[state=open]:zoom-in-100 max-sm:data-[state=open]:duration-(--duration-page) max-sm:data-[state=open]:ease-[var(--ease-drawer)]",
          "data-[state=open]:duration-(--duration-fast) data-[state=open]:ease-[var(--ease-out)] motion-reduce:data-[state=open]:zoom-in-100 motion-reduce:data-[state=open]:slide-in-from-bottom-0",
          last?.by === "key" && "data-[state=open]:animate-none",
        )}
      >
        <DialogTitle className="sr-only">{msg.search()}</DialogTitle>
        <Command shouldFilter={false} className="min-h-0 flex-1 rounded-none has-[[data-suggest]]:overflow-visible">
          <Field
            initial={last?.q ?? ""}
            {...rest}
            onOpen={away(onOpen)}
            onPlay={away(onPlay)}
            onLeave={away(onClose)}
            onEscape={(close) => (escape.current = close)}
          />
        </Command>
      </DialogContent>
    </Dialog>
  );
};
