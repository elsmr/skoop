import { isImdbId } from "@skoop/contract/ids";
import { AnimatePresence, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { ActivatePage } from "@/auth/Activate";
import { OrganizePage } from "@/settings/Organize";
import { Settings, settingsPath } from "@/settings/Settings";
import { WelcomePage } from "@/settings/Welcome";
import { asSeed, seedOf, titleUnder } from "@/title/seed";
import { type Landing, TitlePage } from "@/title/TitlePage";
import type { Title } from "@/library/model";
import type { PlayerOver } from "@/player/PlayerLayer";
import { DUR, EASE, cn } from "@skoop/ui";
import { ACTIVATE, ACTIVITY, ORGANIZE, PLAY_ROUTE, playPath, TITLE_ROUTE, titlePath, WELCOME_ROUTE } from "@/routes";

// Reduced motion keeps only short crossfades.
const REDUCED = { duration: DUR.base };

// A full page over the library. The library stays mounted underneath (its
// scroll survives, and the card is there for the art to return to) but
// is inert. No `layoutScroll`: motion would measure a fixed scroller's art
// without the window's scroll and the card's with it, so the art would fly
// in from wherever the library is scrolled to.
// A title fades its ground in and out under the art, which travels on its own
// (the page holds until the art has landed), and focuses its own heading.
const Page = ({ children, covered, title }: { children: ReactNode; covered?: boolean; title?: boolean }) => {
  const el = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!title) el.current?.focus({ preventScroll: true });
  }, [title]);
  // For index.css, and for the title's ground, which would cover the bar. Measured here, where the bar
  // always has its room: the window's may already be hidden.
  useLayoutEffect(() => {
    const page = el.current;
    if (page) document.documentElement.style.setProperty("--scrollbar-w", `${page.offsetWidth - page.clientWidth}px`);
  }, []);
  return (
    <m.div
      ref={el}
      data-page
      tabIndex={-1}
      layoutRoot
      inert={covered || undefined}
      exit={{
        opacity: 0,
        transition: title ? { duration: DUR.fast, delay: DUR.base, ease: EASE.std } : { duration: DUR.fast },
      }}
      className={cn(
        "fixed inset-0 z-(--z-overlay) overflow-y-auto outline-none [scrollbar-gutter:stable]",
        !title && "bg-background",
      )}
    >
      {title && (
        <m.div
          aria-hidden
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: DUR.slow, ease: EASE.std } }}
          transition={reduce ? REDUCED : { duration: DUR.slow, ease: EASE.std }}
          className="fixed inset-y-0 left-0 right-(--scrollbar-w) -z-(--z-raised) bg-background"
        />
      )}
      {children}
    </m.div>
  );
};

// Which page is over the library. The title stays under the player or the
// downloads tray when that was opened from it.
export const useOverlay = (playerOver: PlayerOver) => {
  const [path] = useLocation();
  const [, titleRoute] = useRoute(TITLE_ROUTE);
  const [, playRoute] = useRoute(PLAY_ROUTE);
  const [onSettings, settingsRoute] = useRoute("/settings/:tab?");
  const routeId =
    titleRoute?.imdbId ??
    (path === ACTIVITY ? titleUnder(window.history.state) : undefined) ??
    (playerOver === "title" ? playRoute?.imdbId : undefined);
  const titleId = routeId !== undefined && isImdbId(routeId) ? routeId : undefined;
  const settings = onSettings ? (settingsRoute?.tab ?? "general") : undefined;
  const activate = path === ACTIVATE;
  const organize = path === ORGANIZE;
  const [welcome, welcomeRoute] = useRoute(WELCOME_ROUTE);
  return {
    titleId,
    activate,
    settings,
    organize,
    welcome,
    step: welcomeRoute?.step,
    open: titleId !== undefined || activate || onSettings || organize || welcome,
  };
};

// The card a title was opened from (TitleCard) is where its art goes back
// to, and so is focus.
const cardsOf = (imdbId: string) => [
  ...document.querySelectorAll<HTMLElement>(`[data-card][href="${titlePath(imdbId)}"]`),
];
const originOf = (imdbId: string) => cardsOf(imdbId).find((el) => el.dataset.origin !== undefined);
const onScreen = (el: HTMLElement | undefined) => {
  const r = el?.getBoundingClientRect();
  return r !== undefined && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
};
const cardArt = (imdbId: string): Landing | undefined => {
  const art = originOf(imdbId)?.querySelector(".title-card-art > :first-child");
  if (!(art instanceof HTMLElement) || !onScreen(art)) return undefined;
  const { left, top, width, height } = art.getBoundingClientRect();
  return { left, top, width, height, borderRadius: getComputedStyle(art).borderTopLeftRadius };
};

// What had focus as something opened over the library. An item of a menu
// stands for the menu's trigger: the item is gone once the menu closes.
export const invoker = () => {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || a === document.body) return undefined;
  const menu = a.closest<HTMLElement>("[role=menu]");
  return menu ? (document.querySelector<HTMLElement>(`[aria-controls="${menu.id}"]`) ?? undefined) : a;
};

// Closing a page hands focus back once it has gone, so a card lights up only
// after the art has landed in it. A title goes to the card the first title
// of the chain came from, else any card of that title; any other page to what
// opened it; failing both, to the library.
const useReturnFocus = (open: boolean, titleId: string | undefined) => {
  const [seen, setSeen] = useState<{
    open: boolean;
    titleId?: string;
    origin?: { id: string; el?: HTMLElement };
    from?: HTMLElement;
  }>({ open, titleId });
  if (seen.open !== open || seen.titleId !== titleId) {
    const opening = open && !seen.open;
    setSeen({
      open,
      titleId,
      origin: titleId && !seen.titleId ? { id: titleId, el: originOf(titleId) } : opening ? undefined : seen.origin,
      from: opening ? invoker() : seen.from,
    });
  }
  return () => {
    if (open) return;
    const o = seen.origin;
    const card = o && (o.el?.isConnected ? o.el : cardsOf(o.id)[0]);
    const back = card ?? (seen.from?.isConnected ? seen.from : document.getElementById("main"));
    back?.focus({ preventScroll: true });
  };
};

type Props = {
  overlay: ReturnType<typeof useOverlay>;
  titles: Title[];
  // Where closing goes: the library the page was opened over.
  libUrl: string;
  // The player is over them.
  covered: boolean;
  // The app's nav, which a title page keeps.
  nav?: ReactNode;
};

export const Overlays = ({
  overlay: { open, titleId, activate, settings, organize, welcome, step },
  titles,
  libUrl,
  covered,
  nav,
}: Props) => {
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const close = () => navigate(libUrl);
  const known = titles.find((t) => t.imdbId === titleId);
  // `back` is where the title was opened from when that is not the library (Add, with its query).
  const fromState = asSeed(window.history.state);
  const seed = known ? { ...seedOf(known), back: fromState?.back } : fromState;
  const restoreFocus = useReturnFocus(open, titleId);

  return (
    <AnimatePresence initial={false} onExitComplete={restoreFocus}>
      {titleId && (
        <Page key={`title-${titleId}`} covered={covered} title>
          <TitlePage
            imdbId={titleId}
            seed={seed}
            fromCard={onScreen(originOf(titleId))}
            cardArt={() => cardArt(titleId)}
            subs={known?.subs}
            titles={titles}
            nav={nav}
            onPlay={(file, o) => navigate(playPath(titleId, file.key, o), { state: file })}
            onClose={() => navigate(seed?.back ?? libUrl)}
          />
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
          <WelcomePage step={step} />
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
