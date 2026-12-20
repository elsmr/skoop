import { isImdbId } from "@skoop/contract/ids";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { type ReactNode, useEffect, useRef } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { ActivatePage } from "@/auth/Activate";
import { AddPage } from "@/add/Add";
import { OrganizePage } from "@/settings/Organize";
import { YourMediaPage } from "@/settings/YourMedia";
import { Settings, settingsPath } from "@/settings/Settings";
import { asSeed, seedOf } from "@/title/seed";
import { TitlePage } from "@/title/TitlePage";
import type { Tab } from "@/library/filters";
import type { Title } from "@/library/model";
import type { PlayerOver } from "@/player/PlayerLayer";
import { ACTIVATE, ADD, ORGANIZE, PLAY_ROUTE, playPath, TITLE_ROUTE, WELCOME } from "@/routes";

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

// Which page is over the library. The title stays under the player when the
// player was opened from it.
export const useOverlay = (playerOver: PlayerOver) => {
  const [path] = useLocation();
  const [, titleRoute] = useRoute(TITLE_ROUTE);
  const [, playRoute] = useRoute(PLAY_ROUTE);
  const [onSettings, settingsRoute] = useRoute("/settings/:tab?");
  const routeId = titleRoute?.imdbId ?? (playerOver === "title" ? playRoute?.imdbId : undefined);
  const titleId = routeId !== undefined && isImdbId(routeId) ? routeId : undefined;
  const settings = onSettings ? (settingsRoute?.tab ?? "general") : undefined;
  const add = path === ADD;
  const activate = path === ACTIVATE;
  const organize = path === ORGANIZE;
  const welcome = path === WELCOME;
  return {
    titleId,
    add,
    activate,
    settings,
    organize,
    welcome,
    open: titleId !== undefined || add || activate || onSettings || organize || welcome,
  };
};

type Props = {
  overlay: ReturnType<typeof useOverlay>;
  titles: Title[];
  // Where closing goes: the library the page was opened over.
  libUrl: string;
  // The player is over them.
  covered: boolean;
};

export const Overlays = ({
  overlay: { titleId, add, activate, settings, organize, welcome },
  titles,
  libUrl,
  covered,
}: Props) => {
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const close = () => navigate(libUrl);
  const known = titles.find((t) => t.imdbId === titleId);
  // `back` is where the title was opened from when that is not the library (Add, with its query).
  const fromState = asSeed(window.history.state);
  const seed = known ? { ...seedOf(known), back: fromState?.back } : fromState;
  const kind = params.get("kind");
  const addKind: Tab = kind === "movie" || kind === "series" ? kind : "all";

  return (
    <AnimatePresence initial={false}>
      {titleId && (
        <Page key={`title-${titleId}`} covered={covered}>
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
      {add && (
        <Page key="add">
          <AddPage q={params.get("q") ?? ""} kind={addKind} onClose={close} />
        </Page>
      )}
      {activate && (
        <Page key="activate">
          <ActivatePage code={params.get("code") ?? ""} onClose={close} />
        </Page>
      )}
      {settings !== undefined && (
        <Page key="settings">
          <Settings tab={settings} onClose={close} />
        </Page>
      )}
      {welcome && (
        <Page key="welcome">
          <YourMediaPage />
        </Page>
      )}
      {organize && (
        <Page key="organize">
          <OrganizePage onClose={() => navigate(settingsPath("library"))} />
        </Page>
      )}
    </AnimatePresence>
  );
};
