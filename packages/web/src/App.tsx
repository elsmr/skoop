import {
  Activity,
  ArrowUpDown,
  Github,
  Keyboard,
  LogOut,
  MoreHorizontal,
  Plus,
  Settings2,
  Search as SearchIcon,
  Tv,
  WifiOff,
} from "lucide-react";
import { isImdbId } from "@skoop/contract/ids";
import { AnimatePresence, LayoutGroup } from "motion/react";
import { toast } from "sonner";
import * as m from "motion/react-m";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useLocation, useRoute, useSearch } from "wouter";
import { type MediaFile, useLive, useWatch } from "@/api";
import { logout } from "@/auth";
import { ActivatePage } from "@/components/Activate";
import { ActivitySheet } from "@/components/Activity";
import { AddPage } from "@/components/Add";
import { Setup } from "@/components/Setup";
import { FiltersMenu } from "@/components/Filters";
import { Logo, Wordmark } from "@/components/Logo";
import { Search } from "@/components/Search";
import { canSee, isSettingsTab, Settings, settingsPath, type SettingsTab } from "@/components/settings/Settings";
import { Kbd, ShortcutsDialog, Tip } from "@/components/Shortcuts";
import { TitleCard } from "@/components/TitleCard";
import { asSeed, type Seed, seedOf, TitlePage } from "@/components/TitlePage";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { gridKeyNav, hint, useShortcuts } from "@/keys";
import { cn } from "@/lib/utils";
import { useMePrefs, usePrefs } from "@/prefs";
import {
  activeFilterCount,
  browserLanguages,
  continueWatching,
  counts,
  facets,
  type Filters,
  isSort,
  list,
  markFailuresSeen,
  merge,
  NO_FILTERS,
  playKey,
  seenFailures,
  type Sort,
  SORTS,
  subtitleLanguages,
  type Tab,
  type Title,
  unseenFailures,
  useHidden,
  view,
} from "@/model";
import { m as msg } from "@/paraglide/messages";
import {
  ACTIVATE,
  ACTIVITY,
  ADD,
  addPath,
  HOME,
  libraryPath,
  parseLibrary,
  playPath,
  SETTINGS,
  tabOf,
  titlePath,
} from "@/routes";
import type { DownloadRow } from "@skoop/contract";

// Its own chunk: the library page never needs it. The sheet warms it when a
// title is playable, so pressing Play does not wait on the network.
const PlayerPage = lazy(() => import("@/player/Player").then((mod) => ({ default: mod.PlayerPage })));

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

// A full page over the library. The library stays mounted underneath (its
// scroll survives, and the card is there for the poster to return to) but
// is inert; this is its own scroll root so the shared poster measures right.
const Page = ({ children, covered }: { children: ReactNode; covered?: boolean }) => {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    el.current?.focus({ preventScroll: true });
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <m.div
      ref={el}
      tabIndex={-1}
      layoutRoot
      layoutScroll
      inert={covered || undefined}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      className="fixed inset-0 z-40 overflow-y-auto bg-background outline-none [scrollbar-gutter:stable]"
    >
      {children}
    </m.div>
  );
};

// One desktop row of the widest grid; the rest lazy-load on scroll.
const EAGER_POSTERS = 8;
const GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-7 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]";

// Same box as the real section: the All tab has a visible group heading, the others hide it.
const Skeleton = ({ heading }: { heading: boolean }) => (
  <div aria-hidden>
    {heading && <div className="shimmer mb-4 h-7 w-24 rounded" />}
    <div className={GRID}>
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i}>
          <div className="shimmer aspect-[2/3] rounded-lg" />
          <div className="shimmer mt-2 h-[17.5px] w-3/4 rounded" />
          <div className="shimmer mt-1 h-3 w-1/3 rounded" />
        </div>
      ))}
    </div>
  </div>
);

export const App = () => {
  const live = useLive();
  const [path, navigate] = useLocation();
  const search = useSearch();
  const [, titleRoute] = useRoute("/title/:imdbId");
  const [, playRoute] = useRoute("/title/:imdbId/play/:key");
  const [onSettings, settingsRoute] = useRoute("/settings/:tab?");
  const [watch, refreshWatch] = useWatch();
  // The player reports as it goes; the title page underneath catches up when it
  // closes. A page loaded straight onto the player still needs its saved position.
  const playing = playRoute !== null;
  useEffect(() => {
    if (!playing || watch === undefined) refreshWatch();
  }, [playing, refreshWatch]);
  const onLibrary = tabOf(path) !== undefined;
  // Overlays keep the library they were opened from underneath, and closing
  // them goes back to it; a fresh load of an overlay URL sits over the default.
  const [libUrl, setLibUrl] = useState(HOME);
  useEffect(() => {
    if (onLibrary) setLibUrl(path + (search ? `?${search}` : ""));
  }, [onLibrary, path, search]);
  const lib = useMemo(() => {
    const [p = "/", s = ""] = onLibrary ? [path, search] : libUrl.split("?");
    return parseLibrary(p, s);
  }, [onLibrary, path, search, libUrl]);
  const { tab, f, sort, q } = lib;
  // Switching tabs is a move; refining the view in place is not.
  const setLib = (patch: Partial<typeof lib>) =>
    navigate(libraryPath({ ...lib, ...patch }), { replace: patch.tab === undefined });
  const setTab = (t: Tab) => setLib({ tab: t });
  const setF = (next: Filters) => setLib({ f: next });
  const setSort = (s: Sort) => setLib({ sort: s });
  // Typing filters at once; the URL follows after a pause, since browsers
  // rate-limit replaceState and Safari throws past its budget.
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]);
  useEffect(() => {
    if (draft === q) return;
    const t = setTimeout(() => setLib({ q: draft }), 250);
    return () => clearTimeout(t);
  }, [draft]);

  const [searching, setSearching] = useState(false);
  // The filter bar is an edge case: tucked above the grid, pulled in by
  // scrolling up at the top or by ⌘F, and pinned while anything is set so a
  // narrowed list always shows its cause.
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterFocus, setFilterFocus] = useState(0);
  const filterRef = useRef<HTMLInputElement>(null);
  const filterPinned = q !== "" || sort !== "title" || activeFilterCount(f) > 0;
  const showFilter = filterOpen || filterPinned;
  useEffect(() => {
    if (filterFocus > 0) filterRef.current?.focus();
  }, [filterFocus]);
  useEffect(() => {
    if (!onLibrary) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && window.scrollY === 0) setFilterOpen(true);
      else if (e.deltaY > 0 && document.activeElement !== filterRef.current) setFilterOpen(false);
    };
    const touch = { y: 0 };
    const onTouchStart = (e: TouchEvent) => {
      touch.y = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (window.scrollY === 0 && (e.touches[0]?.clientY ?? 0) - touch.y > 40) setFilterOpen(true);
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
    };
  }, [onLibrary]);
  const [help, setHelp] = useState(false);
  const activity = path === ACTIVITY;
  const adding = path === ADD;
  const activating = path === ACTIVATE;
  const params = new URLSearchParams(search);
  // A TV asked for a code: offer to finish it here. The daemon sends six of
  // the eight symbols; the last two are read off the TV, so the prompt alone
  // cannot sign anything in. On /activate already, the code just lands.
  useEffect(() => {
    const d = live.device;
    if (!d) return;
    const to = `${ACTIVATE}?code=${d.code}`;
    if (activating) return navigate(to, { replace: true });
    toast(msg.tv_wants_to_sign_in({ name: d.device?.name ?? msg.a_tv() }), {
      id: `device-${d.code}`,
      description: d.device?.model,
      duration: 60_000,
      action: { label: msg.sign_in(), onClick: () => navigate(to) },
    });
  }, [live.device]);
  const addKind: Tab = params.get("kind") === "movie" ? "movie" : params.get("kind") === "series" ? "series" : "all";
  const openAdd = (query = "") => {
    setSearching(false);
    navigate(addPath({ q: query }));
  };
  // An unknown or not-permitted tab lands on General.
  const wantedTab = settingsRoute?.tab ?? "general";
  const settingsTab: SettingsTab = isSettingsTab(wantedTab) ? wantedTab : "general";
  const prefsOpen = onSettings;
  useEffect(() => {
    if (onSettings && (!isSettingsTab(wantedTab) || !canSee(settingsTab))) navigate(settingsPath(), { replace: true });
  }, [onSettings, wantedTab, settingsTab]);
  const { prefs, set: setPrefs, resolved } = usePrefs();
  const { me, set: setMe } = useMePrefs();
  const languages = subtitleLanguages(me?.languages, live.snapshot?.languages);
  const [seen, setSeen] = useState(seenFailures);

  const hidden = useHidden();
  const prevTitles = useRef<Title[]>([]);
  const titles = useMemo(() => {
    const next = merge(live.library, live.snapshot, hidden, prevTitles.current);
    prevTitles.current = next;
    return next;
  }, [live.library, live.snapshot, hidden]);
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
  const recent = useMemo(() => view(titles, "all", NO_FILTERS, "added", "").slice(0, 4), [titles]);
  const toggle = (k: "active" | "following") => setF({ ...f, [k]: !f[k] });
  const facet = useMemo(() => facets(titles), [titles]);
  const n = counts(titles);
  const downloads = live.snapshot?.downloads ?? [];
  const unseen = unseenFailures(downloads, seen, hidden).length;
  const dl = downloads.filter((j) => j.state === "downloading");
  const processing = (live.snapshot?.runs ?? []).filter((r) => r.pending > 0).length;

  const openActivity = () => navigate(ACTIVITY);
  // Acknowledge failures on opening Activity, not on every snapshot while it is open.
  useEffect(() => {
    if (activity) setSeen(markFailuresSeen(live.snapshot?.downloads ?? []));
  }, [activity, live.snapshot?.downloads]);
  const openTitle = (imdbId: string, seed: Seed) => {
    setSearching(false);
    navigate(titlePath(imdbId), { state: seed });
  };
  const open = (t: Title) => openTitle(t.imdbId, seedOf(t));
  const openDownload = (j: DownloadRow) =>
    openTitle(j.imdbId, {
      title: j.item?.title ?? j.imdbId,
      year: j.item?.year,
      kind: j.item?.kind ?? (j.episodeKey === null ? "movie" : "series"),
      poster: j.item?.poster,
    });
  // The player sits over whatever it was opened from, the title page or a
  // card in the library, and closing it returns there.
  const [playerOver, setPlayerOver] = useState<"title" | "library">("title");
  useEffect(() => {
    if (!playRoute) setPlayerOver(titleRoute ? "title" : "library");
  }, [playRoute !== null, titleRoute !== null]);
  // What plays. On its route it is the route; off it, what the route last
  // named, kept while the corner (or the browser's own floating window)
  // shows it. `search` is the opener's word (?t= ?a= ?s= ?on=), read on
  // mount only, so it is frozen with the file rather than followed.
  const [kept, setKept] = useState<{ imdbId: string; key: string; search: string; hint?: MediaFile }>();
  const [pip, setPip] = useState(false);
  useEffect(() => {
    if (playRoute) setKept({ imdbId: playRoute.imdbId, key: playRoute.key, search });
  }, [playRoute?.imdbId, playRoute?.key]);
  const now = playRoute
    ? { imdbId: playRoute.imdbId, key: playRoute.key, search: kept?.key === playRoute.key ? kept.search : search }
    : (prefs.miniPlayer ?? true) || pip
      ? kept
      : undefined;
  // Unmounted is forgotten: the next visit to the same file reads its own search.
  useEffect(() => {
    if (!now && kept) setKept(undefined);
  }, [now === undefined]);
  const playParams = new URLSearchParams(now?.search);
  const routeId = titleRoute?.imdbId ?? (playerOver === "title" ? playRoute?.imdbId : undefined);
  const titleId = routeId !== undefined && isImdbId(routeId) ? routeId : undefined;
  const known = titles.find((t) => t.imdbId === titleId);
  // `back` is where the title was opened from when that is not the library (Add, with its query).
  const fromState = asSeed(window.history.state);
  const seed = known ? { ...seedOf(known), back: fromState?.back } : fromState;

  // Shared by the key handler and the ⌘K palette.
  const actions = useMemo(
    () =>
      // The player owns the keyboard on its route.
      playRoute
        ? {}
        : {
            search: () => setSearching((s) => !s),
            filter: () => {
              if (!onLibrary) navigate(libUrl);
              setFilterOpen(true);
              setFilterFocus((c) => c + 1);
            },
            add: () => openAdd(),
            activity: openActivity,
            settings: () => navigate(SETTINGS),
            help: () => setHelp((h) => !h),
            "tab.all": () => setTab("all"),
            "tab.movie": () => setTab("movie"),
            "tab.series": () => setTab("series"),
            "toggle.active": () => toggle("active"),
            "toggle.following": () => toggle("following"),
          },
    // Tab and filter handlers close over the current library URL; the map is cheap to rebuild.
    [playRoute !== null, lib],
  );
  useShortcuts(actions);
  const play = (t: Title) => {
    const key = (prefs.player ?? "builtin") === "builtin" ? playKey(t, watch) : undefined;
    if (key === undefined) return open(t);
    setSearching(false);
    navigate(playPath(t.imdbId, key));
  };

  // The badge: failures first, else what is actually running; a queued backfill is not a number to shout.
  const alerts = unseen + n.indexingFailed;
  const activityLabel = list(
    [
      dl.length ? msg.n_downloading({ count: dl.length }) : "",
      processing ? msg.n_processing({ count: processing }) : "",
      n.seeding ? msg.n_seeding({ count: n.seeding }) : "",
      unseen ? msg.n_failed({ count: unseen }) : "",
      n.indexingFailed ? msg.n_indexing_failed({ count: n.indexingFailed }) : "",
    ].filter(Boolean),
  );
  const page = titleId !== undefined || playRoute !== null || prefsOpen || adding || activating;
  // The snapshot adds cards (downloads, follows) and the watch state adds the
  // Continue watching row; painting before either lands shifts the grid.
  const loading =
    live.library === undefined || watch === undefined || (live.snapshot === undefined && live.error === undefined);

  return (
    <TooltipProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:ring-2 focus:ring-ring"
      >
        {msg.skip_to_library()}
      </a>

      <div inert={page || undefined}>
        <header className="sticky top-0 z-30 border-b bg-background/55 glass">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap sm:px-6">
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
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  onClick={() => setSearching(true)}
                  aria-keyshortcuts="Meta+K"
                  aria-label={msg.search()}
                >
                  <SearchIcon aria-hidden className="size-4" />
                </Button>
              </Tip>
              <Tip label={msg.add_a_movie_or_series()} keys={["a"]} side="bottom">
                <Button
                  size="icon"
                  className="size-8"
                  onClick={() => openAdd()}
                  aria-keyshortcuts="A"
                  aria-label={msg.add_a_movie_or_series()}
                >
                  <Plus aria-hidden className="size-4" />
                </Button>
              </Tip>
              <Tip label={msg.activity()} keys={["d"]} side="bottom">
                <Button
                  size="icon"
                  variant="ghost"
                  className="relative size-8"
                  onClick={openActivity}
                  aria-label={activityLabel ? `${msg.activity()}: ${activityLabel}` : msg.activity()}
                  aria-keyshortcuts="D"
                >
                  <ActivityIcon active={dl.length > 0 || processing > 0} />
                  {alerts > 0 || dl.length + processing > 0 ? (
                    <span
                      aria-hidden
                      className={cn(
                        "absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-medium tabular-nums",
                        alerts > 0 ? "bg-destructive text-foreground" : "bg-info text-background",
                      )}
                    >
                      {alerts || dl.length + processing}
                    </span>
                  ) : (
                    n.seeding > 0 && (
                      <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-success" />
                    )
                  )}
                </Button>
              </Tip>
              {!live.connected && (
                <span role="status" title={live.error?.message ?? msg.reconnecting()} className="text-warning">
                  <WifiOff aria-hidden className="size-4" />
                  <span className="sr-only">{msg.connection_lost_retrying()}</span>
                </span>
              )}
              <DropdownMenu>
                <Tip label={msg.more()} side="bottom">
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-8" aria-label={msg.more()}>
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
                  <DropdownMenuItem onClick={() => setHelp(true)}>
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

        <main id="main" className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6" tabIndex={-1}>
          <p className="sr-only" role="status" aria-live="polite">
            {activityLabel}
          </p>

          <Setup refreshKey={onSettings} />

          <m.div
            role="group"
            aria-label={msg.filter_and_sort()}
            inert={showFilter ? undefined : true}
            initial={false}
            animate={{
              height: showFilter ? "auto" : 0,
              marginBottom: showFilter ? 24 : 0,
              opacity: showFilter ? 1 : 0,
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
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape" || draft !== "") return;
                  e.currentTarget.blur();
                  setFilterOpen(false);
                }}
                ref={filterRef}
                placeholder={msg.filter()}
                className="h-8 w-44 bg-input/20 pl-8 text-sm md:w-60"
              />
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground"
              />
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
                <DropdownMenuRadioGroup value={sort} onValueChange={(v) => setSort(isSort(v) ? v : "title")}>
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
              {loading ? "" : msg.n_titles({ count: shown.length })}
            </span>
          </m.div>

          {loading ? (
            <Skeleton heading={tab === "all"} />
          ) : shown.length === 0 ? (
            <p className="py-24 text-center text-sm text-muted-foreground">
              {titles.length === 0 ? (
                <>
                  {msg.nothing_in_library_yet()}{" "}
                  <button type="button" className="underline" onClick={() => openAdd()}>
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
                        <TitleCard
                          key={t.imdbId}
                          t={t}
                          direct={(prefs.player ?? "builtin") === "builtin"}
                          watch={watch}
                          onWatch={refreshWatch}
                          ratings={me?.ratings}
                          resume
                          shared={false}
                          eager
                        />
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
                      <span className="ml-1 text-sm font-normal tabular-nums text-muted-foreground">
                        {g.items.length}
                      </span>
                    </h2>
                    <m.ul layout className={GRID} onKeyDown={gridKeyNav}>
                      <AnimatePresence mode="popLayout" initial={false}>
                        {g.items.map((t, i) => (
                          <TitleCard
                            key={t.imdbId}
                            t={t}
                            direct={(prefs.player ?? "builtin") === "builtin"}
                            watch={watch}
                            onWatch={refreshWatch}
                            ratings={me?.ratings}
                            eager={g === groups[0] && i < EAGER_POSTERS}
                          />
                        ))}
                      </AnimatePresence>
                    </m.ul>
                  </section>
                ))}
              </div>
            </LayoutGroup>
          )}
        </main>
      </div>

      <AnimatePresence initial={false}>
        {titleId && (
          <Page key={`title-${titleId}`} covered={playRoute !== null}>
            <TitlePage
              imdbId={titleId}
              seed={seed}
              fromCard={known !== undefined}
              snap={live.snapshot}
              subs={known?.subs}
              player={prefs.player}
              customPlayer={prefs.customPlayer}
              ratings={me?.ratings}
              languages={languages}
              audioLanguages={me?.audio ?? browserLanguages()}
              watch={watch}
              onWatch={refreshWatch}
              cast={live.cast}
              onPlay={(file, o) => navigate(playPath(titleId, file.key, o), { state: file })}
              onClose={() => navigate(seed?.back ?? libUrl)}
            />
          </Page>
        )}
        {adding && (
          <Page key="add">
            <AddPage q={params.get("q") ?? ""} kind={addKind} onClose={() => navigate(libUrl)} />
          </Page>
        )}
        {activating && (
          <Page key="activate">
            <ActivatePage code={params.get("code") ?? ""} onClose={() => navigate(libUrl)} />
          </Page>
        )}
        {prefsOpen && (
          <Page key="settings">
            <Settings
              tab={canSee(settingsTab) ? settingsTab : "general"}
              onClose={() => navigate(libUrl)}
              prefs={prefs}
              onChange={setPrefs}
              players={live.snapshot?.players ?? []}
              me={me}
              onMe={setMe}
              sdhDefault={live.snapshot?.sdh ?? false}
            />
          </Page>
        )}
      </AnimatePresence>

      {now && (
        // Fades in once and stays black across the chunk load, the file fetch,
        // the player mounting and the next episode; the library underneath
        // never shows through. Off its route the same box shrinks into a
        // corner (the same <video>, still playing), or to nothing while the
        // browser's own floating window shows it.
        <m.div
          layout
          transition={{ type: "spring", stiffness: 400, damping: 40 }}
          role={playRoute ? undefined : "region"}
          aria-label={playRoute ? undefined : "Mini player"}
          drag={playRoute || pip ? false : "y"}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onDragEnd={(_, info) => info.offset.y > 80 && setKept(undefined)}
          className={cn(
            "fixed z-50 bg-black animate-in fade-in-0 duration-300",
            playRoute
              ? "inset-0"
              : pip
                ? "right-4 bottom-4 size-px overflow-hidden opacity-0 pointer-events-none"
                : "right-4 bottom-4 w-[min(20rem,100vw-2rem)] overflow-hidden shadow-2xl shadow-black/60 ring-1 ring-white/10",
          )}
          style={{ borderRadius: playRoute ? 0 : 12 }}
        >
          <Suspense fallback={<main className="absolute inset-0 bg-black" aria-busy />}>
            <PlayerPage
              key={`${now.imdbId}/${now.key}`}
              imdbId={now.imdbId}
              fileKey={now.key}
              hint={now.hint}
              languages={languages}
              audioLanguages={me?.audio ?? browserLanguages()}
              prefs={prefs}
              onPrefs={setPrefs}
              start={playParams.has("t") ? Number(playParams.get("t")) : undefined}
              audio={playParams.has("a") ? Number(playParams.get("a")) : undefined}
              sub={playParams.has("s") ? playParams.get("s") || null : undefined}
              indexing={live.snapshot?.indexing ?? []}
              cast={live.cast}
              watch={watch}
              castTo={playParams.get("on") ?? undefined}
              mini={!playRoute}
              onPip={setPip}
              onExpand={() => navigate(playPath(now.imdbId, now.key))}
              onDismiss={() => setKept(undefined)}
              onProgress={(t) =>
                playRoute &&
                navigate(playPath(now.imdbId, now.key, { at: t }), { replace: true, state: window.history.state })
              }
              onClose={() => navigate(playerOver === "title" ? titlePath(now.imdbId) : libUrl)}
              onPlay={(file) =>
                playRoute
                  ? navigate(playPath(now.imdbId, file.key), { replace: true, state: file })
                  : setKept({ imdbId: now.imdbId, key: file.key, search: "", hint: file })
              }
            />
          </Suspense>
        </m.div>
      )}

      <ActivitySheet
        open={activity}
        onOpenChange={(o) => (o ? openActivity() : navigate(libUrl))}
        snap={live.snapshot}
        onOpen={openDownload}
      />
      <Search
        open={searching}
        onOpenChange={setSearching}
        titles={titles}
        resume={pickUp}
        recent={recent}
        actions={actions}
        onPickTitle={open}
        onPlay={play}
        onAdd={openAdd}
      />
      <ShortcutsDialog open={help} onOpenChange={setHelp} />
      <Toaster position="bottom-left" theme={resolved} />
    </TooltipProvider>
  );
};
