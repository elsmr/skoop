import { useEffect, useMemo, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { useDeviceSignIn } from "@/components/Activate";
import { ActivitySheet, useActivityBadge } from "@/components/Activity";
import { Setup } from "@/components/Setup";
import { Search } from "@/components/Search";
import { ShortcutsDialog } from "@/components/Shortcuts";
import {
  FilterBar,
  LibraryGrid,
  LibraryHeader,
  useFilterBar,
  useLibraryUrl,
  useLibraryView,
  useTitles,
} from "@/components/Library";
import { Overlays, useOverlay } from "@/components/Overlays";
import { type Seed, seedOf } from "@/components/title/seed";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useShortcuts } from "@/keys";
import { loadMe, resolvedTheme, usePrefs, usePrefsEffects } from "@/prefs";
import { activeFilterCount, type Filters, playKey, type Sort, type Tab, type Title } from "@/model";
import { m as msg } from "@/paraglide/messages";
import { PlayerLayer, usePlayerOver } from "@/player/PlayerLayer";
import { ACTIVITY, addPath, PLAY_ROUTE, playPath, SETTINGS, titlePath } from "@/routes";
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
  usePrefsEffects();
  const { lib, libUrl, onLibrary, setLib, draft, setDraft } = useLibraryUrl();
  const { tab, f, sort, q } = lib;
  const setTab = (t: Tab) => setLib({ tab: t });
  const setF = (next: Filters) => setLib({ f: next });
  const setSort = (s: Sort) => setLib({ sort: s });

  const [searching, setSearching] = useState(false);
  const filter = useFilterBar(onLibrary, q !== "" || sort !== "title" || activeFilterCount(f) > 0);
  const [help, setHelp] = useState(false);
  const activity = path === ACTIVITY;
  useDeviceSignIn();
  const openAdd = (query = "") => {
    setSearching(false);
    navigate(addPath({ q: query }));
  };
  const prefs = usePrefs();

  const titles = useTitles();
  const badge = useActivityBadge(activity, titles);
  const { shown, groups, pickUp, resume, facet } = useLibraryView(titles, lib, draft);
  const toggle = (k: "active" | "following") => setF({ ...f, [k]: !f[k] });

  const openActivity = () => navigate(ACTIVITY);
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
  const playerOver = usePlayerOver();
  const overlay = useOverlay(playerOver);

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

  const page = overlay.open || playRoute !== null;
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
          badge={badge}
          connected={live.connected}
          error={live.error?.message}
          onSearch={() => setSearching(true)}
          onAdd={() => openAdd()}
          onActivity={openActivity}
          onHelp={() => setHelp(true)}
        />

        <main id="main" className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6" tabIndex={-1}>
          <p className="sr-only" role="status" aria-live="polite">
            {badge.label}
          </p>

          <Setup refreshKey={overlay.settings !== undefined} />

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

      <Overlays overlay={overlay} titles={titles} libUrl={libUrl} covered={playRoute !== null} />

      <PlayerLayer over={playerOver} libUrl={libUrl} />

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
