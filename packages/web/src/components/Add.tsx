import { ArrowLeft, Download, Loader2, Search as SearchIcon } from "lucide-react";
import * as m from "motion/react-m";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";
import { api, type SearchHit } from "@/api";
import { Poster } from "@/components/Poster";
import { reportAdd, seedOf } from "@/components/TitlePage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { list, runtime, type Tab, years } from "@/model";
import { m as msg } from "@/paraglide/messages";
import { addPath, titlePath } from "@/routes";

type Props = { q: string; kind: Tab; onClose: () => void };

const KINDS: { id: Tab; label: () => string }[] = [
  { id: "all", label: msg.all },
  { id: "movie", label: msg.movies },
  { id: "series", label: msg.series },
];

const meta = (h: SearchHit) =>
  [
    h.kind === "series" ? msg.series() : msg.movie(),
    h.kind === "series" && h.status ? h.status : undefined,
    runtime(h.runtimeMin),
    h.genres && list(h.genres.slice(0, 2)),
  ]
    .filter(Boolean)
    .join(" · ");

// One result. The row opens the title page, which owns every way of getting
// the title; a movie also gets the one-click default grab right here, since
// that is what most adds are. Series don't: which seasons is the question.
const Hit = ({
  h,
  back,
  onKeyDown,
  onAdded,
}: {
  h: SearchHit;
  back: string;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onAdded: () => void;
}) => {
  const [, navigate] = useLocation();
  const [busy, setBusy] = useState(false);
  const grab = async () => {
    setBusy(true);
    const r = await api.add({ imdbId: h.imdbId });
    setBusy(false);
    if (!r.ok) return toast.error(r.error.message);
    reportAdd(r.data, navigate);
    if (r.data.downloads.length) onAdded();
  };
  return (
    <li className="group relative flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent/50 has-[a:focus-visible]:ring-1 has-[a:focus-visible]:ring-ring">
      <Link
        href={titlePath(h.imdbId)}
        state={{ ...seedOf(h), back }}
        data-hit
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 items-center gap-3 outline-none after:absolute after:inset-0 after:rounded-lg"
      >
        <div className="w-10 shrink-0">
          <Poster imdbId={h.imdbId} title={h.title} src={h.poster} className="rounded" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {h.title} {h.year && <span className="font-normal text-muted-foreground">({years(h)})</span>}
          </div>
          <div className="truncate text-xs text-muted-foreground">{meta(h)}</div>
          {h.overview && <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground/70">{h.overview}</div>}
        </div>
      </Link>
      {h.inLibrary ? (
        <Badge variant="secondary" className="relative shrink-0">
          {msg.in_library()}
        </Badge>
      ) : (
        h.kind === "movie" && (
          <Button
            size="sm"
            variant="secondary"
            className="relative h-7 shrink-0 text-xs"
            disabled={busy}
            onClick={() => void grab()}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            {msg.download()}
          </Button>
        )
      )}
    </li>
  );
};

// /add?q=&kind=: metadata search. Finding the title is the whole download; the
// title page does the rest and comes back here.
export const AddPage = ({ q, kind, onClose }: Props) => {
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState(q);
  const [hits, setHits] = useState<SearchHit[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const needle = draft.trim();
  const here = addPath({ q, kind });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setDraft(q), [q]);

  // The URL follows the box after a pause; the search runs off the URL.
  useEffect(() => {
    if (needle === q) return;
    const t = setTimeout(() => navigate(addPath({ q: needle, kind }), { replace: true }), 300);
    return () => clearTimeout(t);
  }, [needle]);

  useEffect(() => {
    if (q.length < 2) {
      setHits(undefined);
      setBusy(false);
      return;
    }
    setBusy(true);
    let stale = false;
    void api.search(q, kind === "all" ? undefined : kind).then((r) => {
      if (stale) return;
      setBusy(false);
      if (r.ok) setHits(r.data);
      else {
        setHits([]);
        toast.error(r.error.message);
      }
    });
    return () => {
      stale = true;
    };
  }, [q, kind]);

  const shown = hits?.map((h) => (added.has(h.imdbId) ? { ...h, inLibrary: true } : h));

  // Arrows walk the list; Down from the box enters it, Enter in the box opens the first hit.
  const move = (e: React.KeyboardEvent, from: number) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-hit]") ?? [])];
    if (e.key === "Enter" && from === -1 && rows[0]) {
      e.preventDefault();
      return rows[0].click();
    }
    const to = e.key === "ArrowDown" ? from + 1 : e.key === "ArrowUp" ? from - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    if (to < 0) input.current?.focus();
    else rows[Math.min(rows.length - 1, to)]?.focus();
  };

  return (
    <>
      <div className="sticky top-0 z-30 border-b bg-background/55 glass">
        <div className="mx-auto flex h-12 max-w-2xl items-center px-4 sm:px-6">
          <Button size="sm" variant="ghost" className="-ml-2 gap-1.5 text-muted-foreground" onClick={onClose}>
            <ArrowLeft aria-hidden className="size-4" /> {msg.library()}
          </Button>
        </div>
      </div>

      <main id="main" className="mx-auto max-w-2xl px-4 pb-16 pt-6 sm:px-6" tabIndex={-1}>
        <h1 className="text-2xl leading-tight font-semibold tracking-tight">{msg.add_a_movie_or_series()}</h1>

        <div className="relative mt-4">
          <label htmlFor="add-q" className="sr-only">
            {msg.find_a_movie_or_series()}
          </label>
          <Input
            ref={input}
            id="add-q"
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => move(e, -1)}
            placeholder={msg.add_placeholder()}
            autoComplete="off"
            className="h-11 bg-input/20 pl-10 text-base"
          />
          {busy ? (
            <Loader2 aria-hidden className="absolute left-3.5 top-3.5 size-4 animate-spin text-muted-foreground" />
          ) : (
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute left-3.5 top-3.5 size-4 text-muted-foreground"
            />
          )}
        </div>

        <div role="radiogroup" aria-label={msg.kind()} className="-mx-2.5 mt-3 flex items-center gap-0.5 border-b pb-3">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              role="radio"
              aria-checked={kind === k.id}
              onClick={() => navigate(addPath({ q: needle, kind: k.id }), { replace: true })}
              className={cn(
                "relative rounded-md px-2.5 py-1 text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring",
                kind === k.id && "text-foreground",
              )}
            >
              {k.label()}
              {kind === k.id && (
                <m.span
                  aria-hidden
                  layoutId="add-kind"
                  className="absolute inset-x-2 -bottom-[13px] h-0.5 rounded-full bg-primary"
                  transition={{ type: "spring", stiffness: 500, damping: 40 }}
                />
              )}
            </button>
          ))}
        </div>

        <div className="mt-4">
          {shown === undefined ? (
            q.length < 2 && <p className="text-sm text-muted-foreground">{msg.add_intro()}</p>
          ) : shown.length === 0 ? (
            !busy && <p className="text-sm text-muted-foreground">{msg.nothing_found_for({ query: q })}</p>
          ) : (
            <ul ref={listRef} className="-mx-2 space-y-0.5" aria-label={msg.results()}>
              {shown.map((h, i) => (
                <Hit
                  key={h.imdbId}
                  h={h}
                  back={here}
                  onKeyDown={(e) => move(e, i)}
                  onAdded={() => setAdded((s) => new Set([...s, h.imdbId]))}
                />
              ))}
            </ul>
          )}
        </div>
      </main>
    </>
  );
};
