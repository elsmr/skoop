import { isImdbId } from "@skoop/contract/ids";
import { AnimatePresence } from "motion/react";
import { toast } from "sonner";
import * as m from "motion/react-m";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { connectLive, type MediaFile, refreshWatch, useLive, useWatch } from "@/api";
import { ActivatePage } from "@/components/Activate";
import { ActivitySheet } from "@/components/Activity";
import { AddPage } from "@/components/Add";
import { Setup } from "@/components/Setup";
import { Search } from "@/components/Search";
import { canSee, isSettingsTab, Settings, settingsPath, type SettingsTab } from "@/components/settings/Settings";
import { ShortcutsDialog } from "@/components/Shortcuts";
import { FilterBar, LibraryGrid, LibraryHeader, useFilterBar } from "@/components/Library";
import { asSeed, type Seed, seedOf } from "@/components/title/seed";
import { TitlePage } from "@/components/title/TitlePage";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useShortcuts } from "@/keys";
import { cn } from "@/lib/utils";
import { loadMe, resolvedTheme, usePrefs, usePrefsEffects } from "@/prefs";
import {
  activeFilterCount,
  continueWatching,
  counts,
  facets,
  type Filters,
  list,
  markFailuresSeen,
  merge,
  NO_FILTERS,
  playKey,
  seenFailures,
  type Sort,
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
const PlayerPage = lazy(() => import("@/player/PlayerPage").then((mod) => ({ default: mod.PlayerPage })));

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

export const App = () => {
  const live = useLive();
  const [path, navigate] = useLocation();
  const search = useSearch();
  const [, titleRoute] = useRoute("/title/:imdbId");
  const [, playRoute] = useRoute("/title/:imdbId/play/:key");
  const [onSettings, settingsRoute] = useRoute("/settings/:tab?");
  const watch = useWatch((s) => s.watch);
  useEffect(connectLive, []);
  useEffect(loadMe, []);
  usePrefsEffects();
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
  const filter = useFilterBar(onLibrary, q !== "" || sort !== "title" || activeFilterCount(f) > 0);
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
  const prefs = usePrefs();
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
              filter.reveal();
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
        <LibraryHeader
          lib={lib}
          tab={tab}
          activityLabel={activityLabel}
          alerts={alerts}
          running={dl.length + processing}
          seeding={n.seeding}
          connected={live.connected}
          error={live.error?.message}
          onSearch={() => setSearching(true)}
          onAdd={() => openAdd()}
          onActivity={openActivity}
          onHelp={() => setHelp(true)}
        />

        <main id="main" className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6" tabIndex={-1}>
          <p className="sr-only" role="status" aria-live="polite">
            {activityLabel}
          </p>

          <Setup refreshKey={onSettings} />

          <FilterBar
            show={filter.show}
            inputRef={filter.ref}
            onClose={filter.close}
            draft={draft}
            onDraft={setDraft}
            sort={sort}
            onSort={setSort}
            tab={tab}
            f={f}
            setF={setF}
            facet={facet}
            count={loading ? undefined : shown.length}
          />

          <LibraryGrid
            loading={loading}
            empty={titles.length === 0}
            nothing={shown.length === 0}
            tab={tab}
            resume={resume}
            groups={groups}
            onAdd={() => openAdd()}
          />
        </main>
      </div>

      <AnimatePresence initial={false}>
        {titleId && (
          <Page key={`title-${titleId}`} covered={playRoute !== null}>
            <TitlePage
              imdbId={titleId}
              seed={seed}
              fromCard={known !== undefined}
              subs={known?.subs}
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
            <Settings tab={canSee(settingsTab) ? settingsTab : "general"} onClose={() => navigate(libUrl)} />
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
              start={playParams.has("t") ? Number(playParams.get("t")) : undefined}
              audio={playParams.has("a") ? Number(playParams.get("a")) : undefined}
              sub={playParams.has("s") ? playParams.get("s") || null : undefined}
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
      <Toaster position="bottom-left" theme={resolvedTheme(prefs.theme)} />
    </TooltipProvider>
  );
};
