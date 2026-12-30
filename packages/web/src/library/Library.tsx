import { Download, LogOut, Search as SearchIcon, Settings2, WifiOff } from "lucide-react";
import * as m from "motion/react-m";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { logout } from "@/auth/session";
import type { ActivityBadge } from "@/activity/Activity";
import { Logo, Wordmark } from "@/shared/Logo";
import { Tip } from "@/shared/Shortcuts";
import {
  Avatar,
  IconButton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Indicator,
  KbdCombo,
  spring,
  cn,
} from "@skoop/ui";
import { hint } from "@/keys";
import { useHidden } from "@/activity/dismissed";
import { type Tab } from "@/library/filters";
import { merge } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { HOME, type LibraryState, libraryPath, parseLibrary, SETTINGS, tabOf } from "@/routes";
import { useLive } from "@/api/status";
import { me } from "@/api/users";
import { useFetched } from "@/shared/hooks";

// The nav's places; the library of both kinds is reached from Home, not from here.
const PLACES: { id: "home" | Tab; label: () => string; keys: string }[] = [
  { id: "home", label: msg.home, keys: "1" },
  { id: "movie", label: msg.movies, keys: "2" },
  { id: "series", label: msg.series, keys: "3" },
];

const PILL =
  "relative grid h-9 min-w-9 place-items-center rounded-full px-3 text-body font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring sm:h-10 sm:px-4 pointer-coarse:after:absolute pointer-coarse:after:-inset-1";

// Whether the window has scrolled: the header is glass only over content.
const useScrolled = () => {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 0);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return scrolled;
};

// The TV's top bar: the logo, the places as pills with one highlight gliding
// between them, and on the right downloads (only while something is going on)
// and the gear.
export const LibraryHeader = ({
  lib,
  page,
  badge: { label: activityLabel, alerts, running },
  connected,
  error,
  onSearch,
  onActivity,
}: {
  lib: LibraryState;
  // What is showing under any overlay; undefined for the library of both kinds, which no pill stands for.
  page?: "home" | Tab;
  badge: ActivityBadge;
  connected: boolean;
  error?: string;
  onSearch: () => void;
  onActivity: () => void;
}) => {
  const scrolled = useScrolled();
  const [who] = useFetched(() => me.get());
  return (
    <header
      data-tauri-drag-region="deep"
      data-scrolled={scrolled || undefined}
      className="sticky top-0 z-(--z-header) transition-[background-color,box-shadow] duration-(--duration-slow) data-scrolled:glass-header"
    >
      <div className="mx-auto grid h-(--header-h-compact) max-w-page grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 sm:h-(--header-h) sm:px-6 lg:px-14 macos:ps-(--toolbar-inset)">
        <div className="text-[length:--spacing(6)] text-primary">
          <Link
            href={HOME}
            aria-label="Skoop"
            className="flex w-fit items-center gap-2 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Logo aria-hidden className="size-8" />
            <Wordmark className="max-sm:hidden" />
          </Link>
        </div>
        <nav aria-label={msg.library()} className="flex items-center gap-1">
          <Tip label={msg.search_your_library()} keys={["Meta+k"]} side="bottom">
            <button
              type="button"
              onClick={onSearch}
              aria-keyshortcuts="Meta+K"
              aria-label={msg.search()}
              className={cn(PILL, "px-0 sm:px-0")}
            >
              <SearchIcon aria-hidden className="size-4.5" />
            </button>
          </Tip>
          {PLACES.map((p) => (
            <Tip key={p.id} label={p.label()} keys={[p.keys]} side="bottom">
              <Link
                href={p.id === "home" ? HOME : libraryPath({ ...lib, tab: p.id })}
                aria-current={page === p.id ? "page" : undefined}
                className={cn(PILL, page === p.id && "text-foreground")}
              >
                {page === p.id && (
                  <m.span
                    aria-hidden
                    layoutId="nav-highlight"
                    className="absolute inset-0 rounded-full bg-accent"
                    transition={spring()}
                  />
                )}
                <span className="relative">{p.label()}</span>
              </Link>
            </Tip>
          ))}
        </nav>

        {/* Into the header's padding: the window's buttons are at its edge, and the nav stays centred. */}
        <div className="flex items-center justify-end gap-1.5 titlebar:-me-4 titlebar:pe-(--toolbar-end) titlebar:sm:-me-6 titlebar:lg:-me-14">
          {!connected && (
            <span role="status" title={error ?? msg.reconnecting()} className="px-1 text-warning">
              <WifiOff aria-hidden className="size-4" />
              <span className="sr-only">{msg.connection_lost_retrying()}</span>
            </span>
          )}
          {(running > 0 || alerts > 0) && (
            <Tip label={msg.downloads()} keys={["d"]} side="bottom">
              <IconButton
                className="relative text-muted-foreground max-sm:hidden"
                onClick={onActivity}
                label={activityLabel ? `${msg.downloads()}: ${activityLabel}` : msg.downloads()}
                aria-keyshortcuts="D"
              >
                <Download aria-hidden className="size-4.5" />
                <Indicator
                  count={alerts || running}
                  tone={alerts > 0 ? "destructive" : "primary"}
                  className="absolute top-1 right-0.5"
                />
              </IconButton>
            </Tip>
          )}
          {/* A phone has no room for the downloads button; the avatar carries its dot and the menu its entry. */}
          <DropdownMenu>
            <Tip label={msg.your_account()} side="bottom">
              <DropdownMenuTrigger asChild>
                <IconButton className="relative" label={msg.your_account()}>
                  <Avatar name={who?.name ?? ""} />
                  {(running > 0 || alerts > 0) && (
                    <Indicator
                      tone={alerts > 0 ? "destructive" : "primary"}
                      className="absolute top-1.5 right-1.5 sm:hidden"
                    />
                  )}
                </IconButton>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem onClick={onActivity}>
                <Download aria-hidden className="size-4" /> {msg.downloads()}
                {running > 0 && (
                  <span className="ml-auto text-2xs text-muted-foreground">
                    {msg.foundation_downloads_count({ count: running })}
                  </span>
                )}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={SETTINGS}>
                  <Settings2 aria-hidden className="size-4" /> {msg.settings_ellipsis()}
                  <KbdCombo className="ml-auto" keys={hint("settings")} />
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void logout()}>
                <LogOut aria-hidden className="size-4" /> {msg.sign_out()}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
};

// The library's view lives in the URL. Overlays keep the library they were
// opened from underneath, and closing them goes back to it (`libUrl`); a fresh
// load of an overlay URL sits over the default.
export const useLibraryUrl = () => {
  const [path, navigate] = useLocation();
  const search = useSearch();
  const onLibrary = path === HOME || tabOf(path) !== undefined;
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
  // Home, or the shelf under any overlay.
  const home = (onLibrary ? path : libUrl.split("?")[0]) === HOME;
  const page: "home" | Tab | undefined = home ? "home" : lib.tab === "all" ? undefined : lib.tab;
  return { lib, libUrl, onLibrary, home, page, setLib };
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
