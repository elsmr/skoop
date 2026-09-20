import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Download,
  Film,
  Loader2,
  Rss,
  Search as SearchIcon,
  Tv,
} from "lucide-react";
import * as m from "motion/react-m";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { api, type Candidates, type ItemDetail, type SearchHit } from "@/api";
import type { RatingSource } from "@skoop/api";
import { Ratings } from "@/components/Marks";
import { Poster } from "@/components/Poster";
import { CandidateList } from "@/components/Seasons";
import { AutoDialog, reportAdd, scopeWords, seedOf } from "@/components/TitlePage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { runtime, type Tab, today } from "@/model";
import { addPath, titlePath } from "@/routes";

// `ratings`: sources to show; unset = all.
type Props = { q: string; kind: Tab; ratings?: RatingSource[]; onClose: () => void };

const KINDS: { id: Tab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "movie", label: "Movies" },
  { id: "show", label: "Shows" },
];

const Kind = ({ kind }: { kind: SearchHit["kind"] }) =>
  kind === "show" ? (
    <Tv aria-label="Show" className="size-3.5 shrink-0 text-muted-foreground" />
  ) : (
    <Film aria-label="Movie" className="size-3.5 shrink-0 text-muted-foreground" />
  );

const enter = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 } } as const;

// The picked title: quality profile (the configured default preselected),
// what the indexers have for it under that profile, and the ways to get it.
// Shows get the whole-title actions here; per-season picking is on their page.
const Pick = ({ hit, ratings, onAdded }: { hit: SearchHit; ratings?: RatingSource[]; onAdded: () => void }) => {
  const [, navigate] = useLocation();
  const [detail, setDetail] = useState<ItemDetail | undefined>(undefined);
  const [profile, setProfile] = useState<string | undefined>(undefined);
  const [cands, setCands] = useState<Candidates | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [choosing, setChoosing] = useState(false);
  const chosen = profile ?? detail?.profiles.default;
  const label = detail?.profiles.options.find((o) => o.id === chosen)?.label ?? chosen;
  const owned = hit.inLibrary || (detail?.owned ?? false);
  const item = detail?.item ?? hit;
  const missing =
    detail?.seasons
      .flatMap((s) => s.episodes)
      .filter((e) => !e.owned && !e.active && e.aired !== undefined && e.aired <= today()).length ?? 0;
  const best = cands?.candidates.find((c) => !c.rejected);

  useEffect(() => {
    setDetail(undefined);
    setProfile(undefined);
    setCands(undefined);
    void api.item(hit.imdbId).then((r) => (r.ok ? setDetail(r.data) : toast.error(r.error.message)));
  }, [hit.imdbId]);

  // Movies: the list is the point of the pane, so it loads as soon as the
  // profile is known and again whenever it changes.
  useEffect(() => {
    if (hit.kind !== "movie" || owned || chosen === undefined) return;
    setCands(undefined);
    let stale = false;
    void api.candidates(hit.imdbId, { profile: chosen }).then((r) => {
      if (stale) return;
      if (r.ok) setCands(r.data);
      else toast.error(r.error.message);
    });
    return () => {
      stale = true;
    };
  }, [hit.imdbId, hit.kind, owned, chosen]);

  const add = async (r: { release?: string } = {}, key = "add") => {
    setBusy(key);
    const res = await api.add({ imdbId: hit.imdbId, profile: chosen, ...r });
    setBusy(undefined);
    if (!res.ok) return toast.error(res.error.message);
    reportAdd(res.data, navigate);
    if (res.data.jobs.length) onAdded();
  };
  const follow = async (scope: string) => {
    setChoosing(false);
    const r = await api.follow({ imdbId: hit.imdbId, scope, profile: chosen });
    if (!r.ok) return toast.error(r.error.message);
    toast.success("Auto-download on", { description: scopeWords(scope) });
    onAdded();
  };
  const open = () => navigate(titlePath(hit.imdbId), { state: seedOf(hit) });

  return (
    <m.div {...enter} transition={{ duration: 0.2 }} className="space-y-5">
      <div className="flex gap-4">
        <div className="w-24 shrink-0 sm:w-28">
          <Poster imdbId={hit.imdbId} title={hit.title} src={item.poster} className="shadow-lg shadow-black/20" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-semibold tracking-tight">
            {item.title} {item.year && <span className="font-normal text-muted-foreground">({item.year})</span>}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{hit.kind === "show" ? "Show" : "Movie"}</span>
            {item.status && <span>· {item.status}</span>}
            {item.runtimeMin && <span>· {runtime(item.runtimeMin)}</span>}
            {item.genres?.length ? <span>· {item.genres.slice(0, 3).join(", ")}</span> : null}
          </div>
          <Ratings item={item} show={ratings} className="mt-2" />
          {item.overview && <p className="mt-2 line-clamp-4 text-sm text-foreground/85">{item.overview}</p>}
        </div>
      </div>

      {owned ? (
        <div className="flex items-center gap-3">
          <Badge variant="secondary">In your library</Badge>
          <Button size="sm" variant="secondary" onClick={open}>
            Open <ArrowRight className="size-4" />
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="gap-1.5" disabled={!detail}>
                  <span className="text-muted-foreground">Quality</span>
                  {label ?? "…"}
                  <ChevronDown className="size-3.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>Quality profile</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={chosen} onValueChange={setProfile}>
                  {detail?.profiles.options.map((o) => (
                    <DropdownMenuRadioItem key={o.id} value={o.id}>
                      {o.label}
                      {o.id === detail.profiles.default && (
                        <span className="ml-auto pl-3 text-xs text-muted-foreground">default</span>
                      )}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            {hit.kind === "movie" ? (
              <Button
                size="sm"
                disabled={busy !== undefined || !detail || (cands !== undefined && !best)}
                onClick={() => void add()}
              >
                {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                Download
              </Button>
            ) : (
              <Button size="sm" disabled={busy !== undefined || !detail || missing === 0} onClick={() => void add()}>
                {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                {detail ? `Download ${missing} missing` : "Download"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={!detail}
              onClick={() => (hit.kind === "show" ? setChoosing(true) : void follow("*"))}
            >
              <Rss className="size-4" /> {hit.kind === "show" ? "Auto-download…" : "Auto-download"}
            </Button>
            {hit.kind === "show" && (
              <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={open}>
                Seasons <ArrowRight className="size-4" />
              </Button>
            )}
          </div>

          {hit.kind === "movie" &&
            (cands ? (
              <div>
                {best && (
                  <div className="mb-2 text-xs text-muted-foreground">
                    {cands.candidates.filter((c) => !c.rejected).length} of {cands.candidates.length} fit {label}
                  </div>
                )}
                <CandidateList c={cands} busy={busy} onPick={(key) => void add({ release: key }, key)} />
              </div>
            ) : (
              <div className="space-y-2">
                {Array.from({ length: 3 }, (_, i) => (
                  <div key={i} className="shimmer h-10 rounded-lg" />
                ))}
              </div>
            ))}
        </>
      )}

      <AutoDialog
        open={choosing}
        onOpenChange={setChoosing}
        seasons={detail?.seasons.map((s) => s.season) ?? []}
        onPick={(scope) => void follow(scope)}
      />
    </m.div>
  );
};

// /add?q=&kind=: metadata search with a kind filter, the picked title beside it.
export const AddPage = ({ q, kind, ratings, onClose }: Props) => {
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState(q);
  const [hits, setHits] = useState<SearchHit[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<SearchHit | undefined>(undefined);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const needle = draft.trim();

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

  // A picked hit that the new results no longer hold stays picked: the pane is where the work is.
  const shown = hits?.map((h) => (added.has(h.imdbId) ? { ...h, inLibrary: true } : h));
  const current = picked && (shown?.find((h) => h.imdbId === picked.imdbId) ?? picked);

  // Arrows walk the list; Down from the box enters it.
  const move = (e: React.KeyboardEvent, from: number) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-hit]") ?? [])];
    const to = e.key === "ArrowDown" ? from + 1 : e.key === "ArrowUp" ? from - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    if (to < 0) input.current?.focus();
    else rows[Math.min(rows.length - 1, to)]?.focus();
  };

  return (
    <>
      <div className="sticky top-0 z-30 border-b bg-background/55 glass">
        <div className="mx-auto flex h-12 max-w-5xl items-center gap-2 px-4 sm:px-6">
          <Button size="sm" variant="ghost" className="-ml-2 gap-1.5 text-muted-foreground" onClick={onClose}>
            <ArrowLeft aria-hidden className="size-4" /> Library
          </Button>
          <span className="text-sm font-medium">Add</span>
        </div>
      </div>

      <main id="main" className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:px-6" tabIndex={-1}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <label htmlFor="add-q" className="sr-only">
              Find a movie or show
            </label>
            <Input
              ref={input}
              id="add-q"
              type="search"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => move(e, -1)}
              placeholder="Movie or show title, with a year if you like…"
              autoComplete="off"
              className="h-10 bg-input/20 pl-9 text-base"
            />
            {busy ? (
              <Loader2 aria-hidden className="absolute left-3 top-3 size-4 animate-spin text-muted-foreground" />
            ) : (
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"
              />
            )}
          </div>
          <div role="radiogroup" aria-label="Kind" className="flex rounded-md border p-0.5">
            {KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                role="radio"
                aria-checked={kind === k.id}
                onClick={() => navigate(addPath({ q: needle, kind: k.id }), { replace: true })}
                className={cn(
                  "rounded px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground",
                  kind === k.id && "bg-muted text-foreground",
                )}
              >
                {k.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 grid gap-8 md:grid-cols-[20rem_minmax(0,1fr)]">
          <div className={cn(current && "hidden md:block")}>
            {shown === undefined ? (
              q.length < 2 && (
                <p className="text-sm text-muted-foreground">
                  Type a title. Pick a result to see what your indexers have for it.
                </p>
              )
            ) : shown.length === 0 ? (
              !busy && <p className="text-sm text-muted-foreground">Nothing found for “{q}”.</p>
            ) : (
              <ul ref={list} className="-mx-2 space-y-0.5" aria-label="Results">
                {shown.map((h, i) => (
                  <li key={h.imdbId}>
                    <button
                      type="button"
                      data-hit
                      aria-current={current?.imdbId === h.imdbId || undefined}
                      onClick={() => setPicked(h)}
                      onKeyDown={(e) => move(e, i)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring",
                        current?.imdbId === h.imdbId && "bg-accent/60",
                      )}
                    >
                      <div className="w-8 shrink-0">
                        <Poster imdbId={h.imdbId} title={h.title} src={h.poster} className="rounded" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm">
                          {h.title} {h.year && <span className="text-muted-foreground">({h.year})</span>}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">{h.overview}</div>
                      </div>
                      {h.inLibrary ? <Badge variant="secondary">in library</Badge> : <Kind kind={h.kind} />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="min-w-0">
            {current ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className="-ml-2 mb-3 gap-1.5 text-muted-foreground md:hidden"
                  onClick={() => setPicked(undefined)}
                >
                  <ArrowLeft className="size-4" /> Results
                </Button>
                <Pick
                  key={current.imdbId}
                  hit={current}
                  ratings={ratings}
                  onAdded={() => setAdded((s) => new Set([...s, current.imdbId]))}
                />
              </>
            ) : (
              shown &&
              shown.length > 0 && <p className="hidden text-sm text-muted-foreground md:block">Pick a result.</p>
            )}
          </div>
        </div>
      </main>
    </>
  );
};
