import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { useDeviceSignIn } from "@/auth/Activate";
import { ActivitySheet, useActivityBadge } from "@/activity/Activity";
import { Setup } from "@/settings/Setup";
import { useOfferSetup } from "@/settings/Welcome";
import { Search, type SearchOpen } from "@/library/Search";
import { ShortcutsDialog } from "@/shared/Shortcuts";
import { LibraryHeader, useLibraryUrl, useTitles } from "@/library/Library";
import { Home } from "@/library/Home";
import { Shelf, useFilterPanel } from "@/library/Shelf";
import { Overlays, useOverlay } from "@/Overlays";
import { asSeed, overTitle, type Seed, seedOf } from "@/title/seed";
import { Toaster, TooltipProvider } from "@skoop/ui";
import { useShortcuts } from "@/keys";
import { loadMe, resolvedTheme, usePrefs, usePrefsEffects } from "@/prefs";
import { type Filters, type Tab } from "@/library/filters";
import { continueWatching, playKey, type Title } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { PlayerLayer, usePlayerOver } from "@/player/PlayerLayer";
import { offerDesktopUpdate } from "@/player/native";
import { ACTIVITY, ADD, HOME, LIBRARY, PLAY_ROUTE, playPath, SETTINGS, titlePath } from "@/routes";
import type { DownloadRow } from "@skoop/contract";
import { connectLive, useLive } from "@/api/status";
import { useWatch } from "@/api/watch";

export const App = () => {
  const live = useLive();
  const [path, navigate] = useLocation();
  const [, playRoute] = useRoute(PLAY_ROUTE);
  const watch = useWatch((s) => s.watch);
  useEffect(connectLive, []);
  useEffect(loadMe, []);
  useEffect(offerDesktopUpdate, []);
  useOfferSetup();
  usePrefsEffects();
  const { lib, libUrl, onLibrary, home, page: shown, setLib } = useLibraryUrl();
  const { f } = lib;
  const setTab = (t: Tab) => setLib({ tab: t });
  const setF = (next: Filters) => setLib({ f: next });

  const [searching, setSearching] = useState<SearchOpen>();
  const filter = useFilterPanel();
  const [help, setHelp] = useState(false);
  const activity = path === ACTIVITY;
  useDeviceSignIn();
  // /add?q= is the search field holding the query, over the library.
  const search = useSearch();
  const [onAdd, setOnAdd] = useState(false);
  if ((path === ADD) !== onAdd) {
    setOnAdd(path === ADD);
    if (path === ADD) setSearching({ by: "key", q: new URLSearchParams(search).get("q") ?? "" });
  }
  const leaveAdd = useEffectEvent(() => navigate(libUrl, { replace: true }));
  useEffect(() => {
    if (path === ADD) leaveAdd();
  }, [path]);
  const prefs = usePrefs();

  const titles = useTitles();
  const badge = useActivityBadge(activity, titles);
  const pickUp = useMemo(() => continueWatching(titles, watch), [titles, watch]);
  const toggle = (k: "active" | "following") => setF({ ...f, [k]: !f[k] });

  const openTitle = (imdbId: string, seed: Seed) => {
    setSearching(undefined);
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
  const playerOver = usePlayerOver();
  const overlay = useOverlay(playerOver);
  const openActivity = () =>
    navigate(ACTIVITY, {
      state: overlay.titleId && overTitle(overlay.titleId, asSeed(window.history.state)),
    });
  const closeActivity = () =>
    overlay.titleId ? navigate(titlePath(overlay.titleId), { state: window.history.state }) : navigate(libUrl);

  // Shared by the key handler and the ⌘K palette. The player owns the keyboard on its route.
  const actions = playRoute
    ? {}
    : {
        search: () => setSearching((s) => (s ? undefined : { by: "key" })),
        filter: () => {
          if (home) navigate(LIBRARY);
          else if (!onLibrary) navigate(libUrl);
          filter.reveal();
        },
        add: () => setSearching({ by: "key" }),
        activity: openActivity,
        settings: () => navigate(SETTINGS),
        help: () => setHelp((h) => !h),
        "tab.all": () => navigate(HOME),
        "tab.movie": () => setTab("movie"),
        "tab.series": () => setTab("series"),
        "toggle.active": () => toggle("active"),
        "toggle.following": () => toggle("following"),
      };
  useShortcuts(actions);
  const play = (t: Title) => {
    const key = (prefs.player ?? "builtin") === "builtin" ? playKey(t, watch) : undefined;
    if (key === undefined) return open(t);
    setSearching(undefined);
    navigate(playPath(t.imdbId, key));
  };

  const page = overlay.open || playRoute !== null;
  // The snapshot adds cards (downloads, follows) and the watch state adds the
  // Continue watching row; painting before either lands shifts the grid.
  const loading =
    live.library === undefined || watch === undefined || (live.snapshot === undefined && live.error === undefined);

  const header = (
    <LibraryHeader
      lib={lib}
      page={overlay.titleId ? undefined : shown}
      badge={badge}
      connected={live.connected}
      error={live.error?.message}
      onSearch={() => setSearching({ by: "click" })}
      onActivity={openActivity}
    />
  );

  return (
    <TooltipProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-(--z-popover) focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-body focus:ring-2 focus:ring-ring macos:focus:left-(--toolbar-inset)"
      >
        {msg.a11y_skip_to_content()}
      </a>

      <div inert={page || undefined}>
        {header}

        {/* A page over the library has its own main, which the skip link must reach. */}
        <main id={page ? undefined : "main"} className="mx-auto max-w-page px-4 py-5 sm:px-6 lg:px-14" tabIndex={-1}>
          <p className="sr-only" role="status" aria-live="polite">
            {badge.label}
          </p>

          {/* Asked again as these open and close: they are where what it lists gets fixed. */}
          <Setup key={String(overlay.settings !== undefined || overlay.welcome || overlay.organize)} />

          {home && <h1 className="sr-only">{msg.home()}</h1>}
          {home ? (
            <Home titles={titles} loading={loading} onAdd={() => setSearching({ by: "click" })} />
          ) : (
            <Shelf
              lib={lib}
              setLib={setLib}
              titles={titles}
              loading={loading}
              filter={filter}
              onAdd={() => setSearching({ by: "click" })}
            />
          )}
        </main>
      </div>

      <Overlays overlay={overlay} titles={titles} libUrl={libUrl} covered={playRoute !== null} nav={header} />

      <PlayerLayer over={playerOver} libUrl={libUrl} />

      <ActivitySheet
        open={activity}
        onOpenChange={(o) => (o ? openActivity() : closeActivity())}
        snap={live.snapshot}
        onOpen={openDownload}
      />
      <Search
        open={searching}
        onClose={() => setSearching(undefined)}
        titles={titles}
        resume={pickUp}
        actions={actions}
        onOpen={openTitle}
        onPlay={play}
      />
      <ShortcutsDialog open={help} onOpenChange={setHelp} />
      <Toaster position="bottom-center" theme={resolvedTheme(prefs.theme)} />
    </TooltipProvider>
  );
};
