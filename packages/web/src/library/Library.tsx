import {
  Activity,
  ArrowUpDown,
  Github,
  Keyboard,
  LogOut,
  MoreHorizontal,
  Plus,
  Search as SearchIcon,
  Settings2,
  Tv,
  WifiOff,
} from "lucide-react";
import { AnimatePresence, LayoutGroup } from "motion/react";
import * as m from "motion/react-m";
import { type RefObject, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { logout } from "@/auth/session";
import type { ActivityBadge } from "@/activity/Activity";
import { FiltersMenu } from "@/library/FiltersMenu";
import { Logo, Wordmark } from "@/shared/Logo";
import { Kbd, Tip } from "@/shared/Shortcuts";
import { TitleCard } from "@/library/TitleCard";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { Skeleton } from "@/shared/ui/skeleton";
import { gridKeyNav, hint } from "@/keys";
import { cn } from "@/shared/utils";
import { useHidden } from "@/activity/dismissed";
import { activeFilterCount, facets, type Filters, isSort, type Sort, SORTS, type Tab, view } from "@/library/filters";
import { continueWatching, merge, type Title } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { ACTIVATE, HOME, type LibraryState, libraryPath, parseLibrary, SETTINGS, tabOf } from "@/routes";
import { useLive } from "@/api/status";
import { useWatch } from "@/api/watch";

const TABS: { id: Tab; label: () => string }[] = [
  { id: "all", label: msg.home },
  { id: "movie", label: msg.movies },
  { id: "series", label: msg.series },
];
const KIND_LABEL: Record<Title["kind"], () => string> = { movie: msg.movies, series: msg.series };

// The tray stays put; only the arrow moves while something is downloading.
const ActivityIcon = ({ active }: { active: boolean }) => (
  <Activity aria-hidden className={cn("size-4", active && "animate-trace")} />
);

// One desktop row of the widest grid; the rest lazy-load on scroll.
const EAGER_POSTERS = 8;
const GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-7 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]";

// Same box as the real section: the All tab has a visible group heading, the others hide it.
const LibrarySkeleton = ({ heading }: { heading: boolean }) => (
  <div aria-hidden>
    {heading && <Skeleton className="mb-4 h-7 w-24 rounded" />}
    <div className={GRID}>
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i}>
          <Skeleton className="aspect-[2/3]" />
          <Skeleton className="mt-2 h-[17.5px] w-3/4 rounded" />
          <Skeleton className="mt-1 h-3 w-1/3 rounded" />
        </div>
      ))}
    </div>
  </div>
);

// The library's top bar: the wordmark, the tabs, and the way to everything else.
export const LibraryHeader = ({
  lib,
  tab,
  badge: { label: activityLabel, alerts, running, seeding },
  connected,
  error,
  onSearch,
  onAdd,
  onActivity,
  onHelp,
}: {
  lib: LibraryState;
  tab: Tab;
  badge: ActivityBadge;
  connected: boolean;
  error?: string;
  onSearch: () => void;
  onAdd: () => void;
  onActivity: () => void;
  onHelp: () => void;
}) => (
  <header data-tauri-drag-region="deep" className="sticky top-0 z-30 border-b bg-background/55 glass">
    <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap sm:px-6 macos:h-(--toolbar-h) macos:py-0 macos:ps-(--toolbar-inset)">
      <h1 className="text-2xl text-primary">
        <Link
          href={HOME}
          className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Logo aria-hidden className="size-8" />
          <Wordmark />
        </Link>
      </h1>
      <nav
        aria-label={msg.library()}
        className="order-last -mx-2.5 flex w-full items-center gap-0.5 sm:order-none sm:mx-0 sm:ml-2 sm:w-auto"
      >
        {TABS.map((t, i) => (
          <Tip key={t.id} label={t.label()} keys={[String(i + 1)]} side="bottom">
            <Link
              href={libraryPath({ ...lib, tab: t.id })}
              aria-current={tab === t.id ? "page" : undefined}
              className={cn(
                "relative rounded-md px-2.5 py-1 text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring",
                tab === t.id && "text-foreground",
              )}
            >
              {t.label()}
              {tab === t.id && (
                <m.span
                  aria-hidden
                  layoutId="tab"
                  className="absolute inset-x-2 -bottom-[13px] h-0.5 rounded-full bg-primary"
                  transition={{ type: "spring", stiffness: 500, damping: 40 }}
                />
              )}
            </Link>
          </Tip>
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-2">
        <Tip label={msg.search_your_library()} keys={["Meta+k"]} side="bottom">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={onSearch}
            aria-keyshortcuts="Meta+K"
            aria-label={msg.search()}
          >
            <SearchIcon aria-hidden className="size-4" />
          </Button>
        </Tip>
        <Tip label={msg.add_a_movie_or_series()} keys={["a"]} side="bottom">
          <Button size="icon-sm" onClick={onAdd} aria-keyshortcuts="A" aria-label={msg.add_a_movie_or_series()}>
            <Plus aria-hidden className="size-4" />
          </Button>
        </Tip>
        <Tip label={msg.activity()} keys={["d"]} side="bottom">
          <Button
            size="icon-sm"
            variant="ghost"
            className="relative"
            onClick={onActivity}
            aria-label={activityLabel ? `${msg.activity()}: ${activityLabel}` : msg.activity()}
            aria-keyshortcuts="D"
          >
            <ActivityIcon active={running > 0} />
            {alerts > 0 || running > 0 ? (
              <span
                aria-hidden
                className={cn(
                  "absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-medium tabular-nums",
                  alerts > 0 ? "bg-destructive text-foreground" : "bg-info text-background",
                )}
              >
                {alerts || running}
              </span>
            ) : (
              seeding > 0 && <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-success" />
            )}
          </Button>
        </Tip>
        {!connected && (
          <span role="status" title={error ?? msg.reconnecting()} className="text-warning">
            <WifiOff aria-hidden className="size-4" />
            <span className="sr-only">{msg.connection_lost_retrying()}</span>
          </span>
        )}
        <DropdownMenu>
          <Tip label={msg.more()} side="bottom">
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={msg.more()}>
                <MoreHorizontal aria-hidden className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={SETTINGS}>
                <Settings2 aria-hidden className="size-4" /> {msg.settings_ellipsis()}
                <Kbd className="ml-auto">{hint("settings")}</Kbd>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onHelp}>
              <Keyboard aria-hidden className="size-4" /> {msg.keyboard_shortcuts()}
              <Kbd className="ml-auto">?</Kbd>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={ACTIVATE}>
                <Tv aria-hidden className="size-4" /> {msg.sign_in_a_tv()}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void logout()}>
              <LogOut aria-hidden className="size-4" /> {msg.sign_out()}
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href="https://github.com/elsmr/skoop" target="_blank" rel="noreferrer">
                <Github aria-hidden className="size-4" /> GitHub
              </a>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  </header>
);

// The library's view lives in the URL. Overlays keep the library they were
// opened from underneath, and closing them goes back to it (`libUrl`); a fresh
// load of an overlay URL sits over the default.
export const useLibraryUrl = () => {
  const [path, navigate] = useLocation();
  const search = useSearch();
  const onLibrary = tabOf(path) !== undefined;
  const [libUrl, setLibUrl] = useState(HOME);
  const here = path + (search ? `?${search}` : "");
  if (onLibrary && libUrl !== here) setLibUrl(here);
  const lib = useMemo(() => {
    const [p = "/", s = ""] = onLibrary ? [path, search] : libUrl.split("?");
    return parseLibrary(p, s);
  }, [onLibrary, path, search, libUrl]);
  // Switching tabs is a move; refining the view in place is not.
  const setLib = (patch: Partial<LibraryState>) =>
    navigate(libraryPath({ ...lib, ...patch }), { replace: patch.tab === undefined });
  // Typing filters at once; the URL follows after a pause, since browsers
  // rate-limit replaceState and Safari throws past its budget.
  const [draft, setDraft] = useState(lib.q);
  // Back and forward move the URL under the box.
  const [shownQ, setShownQ] = useState(lib.q);
  if (lib.q !== shownQ) {
    setShownQ(lib.q);
    setDraft(lib.q);
  }
  const follow = useEffectEvent((q: string) => setLib({ q }));
  useEffect(() => {
    if (draft === lib.q) return;
    const t = setTimeout(() => follow(draft), 250);
    return () => clearTimeout(t);
  }, [draft, lib.q]);
  return { lib, libUrl, onLibrary, setLib, draft, setDraft };
};

// Every title the library shows, from the listing and the snapshot. A title
// keeps its identity when nothing about it changed, so memoised cards skip.
export const useTitles = () => {
  const library = useLive((s) => s.library);
  const snapshot = useLive((s) => s.snapshot);
  const hidden = useHidden();
  const [merged, setMerged] = useState(() => ({
    library,
    snapshot,
    hidden,
    titles: merge(library, snapshot, hidden, []),
  }));
  if (merged.library !== library || merged.snapshot !== snapshot || merged.hidden !== hidden)
    setMerged({ library, snapshot, hidden, titles: merge(library, snapshot, hidden, merged.titles) });
  return merged.titles;
};

// What the grid shows for the URL's view and the filter text being typed.
export const useLibraryView = (titles: Title[], { tab, f, sort }: LibraryState, draft: string) => {
  const watch = useWatch((s) => s.watch);
  const shown = useMemo(() => view(titles, tab, f, sort, draft), [titles, tab, f, sort, draft]);
  const groups = useMemo(
    () =>
      tab === "all"
        ? (["movie", "series"] as const)
            .map((k) => ({ kind: k, items: shown.filter((t) => t.kind === k) }))
            .filter((g) => g.items.length)
        : [{ kind: tab, items: shown }],
    [shown, tab],
  );
  const pickUp = useMemo(() => continueWatching(titles, watch), [titles, watch]);
  // Only on the plain All view: a refined view is the user looking for something.
  const resume = tab === "all" && draft === "" && activeFilterCount(f) === 0 ? pickUp : [];
  const facet = useMemo(() => facets(titles), [titles]);
  return { shown, groups, pickUp, resume, facet };
};

// The filter bar is an edge case: tucked above the grid, pulled in by
// scrolling up at the top or by ⌘F, and pinned while anything is set so a
// narrowed list always shows its cause.
export const useFilterBar = (active: boolean, pinned: boolean) => {
  const [open, setOpen] = useState(false);
  const [focusCount, setFocusCount] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusCount > 0) ref.current?.focus();
  }, [focusCount]);
  useEffect(() => {
    if (!active) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && window.scrollY === 0) setOpen(true);
      else if (e.deltaY > 0 && document.activeElement !== ref.current) setOpen(false);
    };
    const touch = { y: 0 };
    const onTouchStart = (e: TouchEvent) => {
      touch.y = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (window.scrollY === 0 && (e.touches[0]?.clientY ?? 0) - touch.y > 40) setOpen(true);
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
    };
  }, [active]);
  return {
    show: open || pinned,
    ref,
    close: () => setOpen(false),
    reveal: () => {
      setOpen(true);
      setFocusCount((c) => c + 1);
    },
  };
};

export const FilterBar = ({
  show,
  inputRef,
  onClose,
  draft,
  onDraft,
  sort,
  onSort,
  tab,
  f,
  setF,
  facet,
  count,
}: {
  show: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  draft: string;
  onDraft: (q: string) => void;
  sort: Sort;
  onSort: (s: Sort) => void;
  tab: Tab;
  f: Filters;
  setF: (f: Filters) => void;
  facet: ReturnType<typeof facets>;
  // Unset while the library loads.
  count?: number;
}) => (
  <m.div
    role="group"
    aria-label={msg.filter_and_sort()}
    inert={show ? undefined : true}
    initial={false}
    animate={{
      height: show ? "auto" : 0,
      marginBottom: show ? 24 : 0,
      opacity: show ? 1 : 0,
    }}
    transition={{ type: "spring", stiffness: 500, damping: 40 }}
    className="flex flex-wrap items-center gap-2 overflow-hidden"
  >
    <div className="relative">
      <label htmlFor="filter" className="sr-only">
        {msg.filter_by_title()}
      </label>
      <Input
        id="filter"
        type="search"
        value={draft}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || draft !== "") return;
          e.currentTarget.blur();
          onClose();
        }}
        ref={inputRef}
        placeholder={msg.filter()}
        className="h-8 w-44 bg-input/20 pl-8 text-sm md:w-60"
      />
      <SearchIcon aria-hidden className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
    </div>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs font-normal text-muted-foreground">
          <ArrowUpDown aria-hidden className="size-3.5" />
          {SORTS.find((x) => x.id === sort)?.label()}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>{msg.sort_by()}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={sort} onValueChange={(v) => onSort(isSort(v) ? v : "title")}>
          {SORTS.map((x) => (
            <DropdownMenuRadioItem key={x.id} value={x.id}>
              {x.label()}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    <FiltersMenu tab={tab} f={f} setF={setF} facet={facet} />
    <span className="ml-auto text-xs tabular-nums text-muted-foreground" aria-live="polite">
      {count === undefined ? "" : msg.n_titles({ count })}
    </span>
  </m.div>
);

// Continue watching, then one section per kind (one only, headed for screen
// readers, on a single tab); a skeleton of the same shape while loading.
export const LibraryGrid = ({
  loading,
  empty,
  nothing,
  tab,
  resume,
  groups,
  onAdd,
}: {
  loading: boolean;
  // Nothing in the library at all, or nothing this view lets through.
  empty: boolean;
  nothing: boolean;
  tab: Tab;
  resume: Title[];
  groups: { kind: Title["kind"]; items: Title[] }[];
  onAdd: () => void;
}) =>
  loading ? (
    <LibrarySkeleton heading={tab === "all"} />
  ) : nothing ? (
    <p className="py-24 text-center text-sm text-muted-foreground">
      {empty ? (
        <>
          {msg.nothing_in_library_yet()}{" "}
          <button type="button" className="underline" onClick={onAdd}>
            {msg.add_a_title()}
          </button>
          .
        </>
      ) : (
        msg.nothing_matches()
      )}
    </p>
  ) : (
    <LayoutGroup>
      <div className="space-y-12">
        {resume.length > 0 && (
          <section aria-labelledby="h-resume">
            <h2 id="h-resume" className="mb-4 text-lg font-semibold tracking-tight">
              {msg.continue_watching()}
            </h2>
            <ul className={GRID} onKeyDown={gridKeyNav}>
              {resume.map((t) => (
                <TitleCard key={t.imdbId} t={t} resume shared={false} eager />
              ))}
            </ul>
          </section>
        )}
        {groups.map((g) => (
          <section key={g.kind} aria-labelledby={`h-${g.kind}`}>
            <h2
              id={`h-${g.kind}`}
              className={cn("mb-4 text-lg font-semibold tracking-tight", tab !== "all" && "sr-only")}
            >
              {KIND_LABEL[g.kind]()}{" "}
              <span className="ml-1 text-sm font-normal tabular-nums text-muted-foreground">{g.items.length}</span>
            </h2>
            <m.ul layout className={GRID} onKeyDown={gridKeyNav}>
              <AnimatePresence mode="popLayout" initial={false}>
                {g.items.map((t, i) => (
                  <TitleCard key={t.imdbId} t={t} eager={g === groups[0] && i < EAGER_POSTERS} />
                ))}
              </AnimatePresence>
            </m.ul>
          </section>
        ))}
      </div>
    </LayoutGroup>
  );
