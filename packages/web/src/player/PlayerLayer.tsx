import { useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { attemptAsync } from "@skoop/std/result";
import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DUR, EASE, snappy, cn, PortalContainer } from "@skoop/ui";
import { useLocation, useRoute, useSearch } from "wouter";
import { usePrefs } from "@/prefs";
import { PLAY_ROUTE, playPath, TITLE_ROUTE, titlePath } from "@/routes";
import type { MediaFile } from "@skoop/contract";
import { refreshWatch, useWatch } from "@/api/watch";
import { forget } from "@/player/carry";
import { copyStyles, pipLeavesPage, type PipReason } from "@/player/pip";
import { desktop } from "@/player/native";

// Its own chunk: the library page never needs it. The sheet warms it when a
// title is playable, so pressing Play does not wait on the network.
const PlayerPage = lazy(() => import("@/player/PlayerPage").then((mod) => ({ default: mod.PlayerPage })));

export type PlayerOver = "title" | "library";

// The player sits over whatever it was opened from, the title page or a
// card in the library, and closing it returns there. The play URL is the
// same either way, so this is remembered rather than read off the route.
export const usePlayerOver = () => {
  const [, titleRoute] = useRoute(TITLE_ROUTE);
  const [, playRoute] = useRoute(PLAY_ROUTE);
  const [over, setOver] = useState<PlayerOver>("title");
  const under: PlayerOver = titleRoute ? "title" : "library";
  if (!playRoute && over !== under) setOver(under);
  return over;
};

export const PlayerLayer = ({ over, libUrl }: { over: PlayerOver; libUrl: string }) => {
  const [, navigate] = useLocation();
  const search = useSearch();
  const [, playRoute] = useRoute(PLAY_ROUTE);
  const watch = useWatch((s) => s.watch);
  // mpv draws only under the full-size player: in the desktop shell a corner
  // or a floating window would be sound without a picture.
  const miniPlayer = usePrefs((s) => s.miniPlayer ?? false) && !desktop();
  // The player reports as it goes; the title page underneath catches up when it
  // closes, once the corner has landed: its re-render would stall the shrink.
  // A page loaded straight onto the player still needs its saved position.
  const playing = playRoute !== null;
  const refresh = useEffectEvent(() => {
    if (!playing || watch === undefined) refreshWatch();
  });
  useEffect(() => {
    if (playing || !box.current) refresh();
  }, [playing]);
  // What plays. On its route it is the route; off it, what the route last
  // named, kept while the corner (or the browser's own floating window)
  // shows it. `search` is the opener's word (?t= ?a= ?s= ?on=), read on
  // mount only, so it is frozen with the file rather than followed.
  const [kept, setKept] = useState<{ imdbId: string; key: string; search: string; hint?: MediaFile }>();
  const [pip, setPip] = useState(false);
  // The player renders into a node of its own, which moves into a Document
  // PiP window and back: React keeps it mounted, so the <video> plays on.
  const [host] = useState(() => document.createElement("div"));
  const [win, setWin] = useState<Window>();
  const away = pip || win !== undefined;
  // Reduced motion snaps the layout, so the box fades in where it lands instead.
  const box = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const docked = playing ? "full" : away ? "pip" : "mini";
  // Into a floating window and back the box jumps: there is nothing on
  // screen to move between, and the window is another document. Kept until
  // the next move, since motion reads the transition after this render.
  const [moved, setMoved] = useState({ from: docked, to: docked });
  if (moved.to !== docked) setMoved({ from: moved.to, to: docked });
  const jump = moved.from === "pip" || moved.to === "pip";
  const fade = useEffectEvent(() => {
    if (reduce && docked !== "pip")
      box.current?.animate(
        { opacity: [0, 1] },
        { duration: DUR.base * 1000, easing: `cubic-bezier(${EASE.std.join()})` },
      );
  });
  useEffect(() => fade(), [docked]);
  if (playRoute && (kept?.imdbId !== playRoute.imdbId || kept.key !== playRoute.key))
    setKept({ imdbId: playRoute.imdbId, key: playRoute.key, search });
  const now = playRoute
    ? { imdbId: playRoute.imdbId, key: playRoute.key, search: kept?.key === playRoute.key ? kept.search : search }
    : miniPlayer || away
      ? kept
      : undefined;
  // Unmounted is forgotten: the next visit to the same file reads its own search.
  if (!now && kept) setKept(undefined);
  // The volume and the tracks picked by hand carry on between a title's episodes, not past it.
  const carrying = now?.imdbId;
  useEffect(() => forget, [carrying]);
  useLayoutEffect(() => {
    const to = win?.document.body ?? box.current;
    if (to && host.parentNode !== to) to.append(host);
  });
  // Out of any floating window, the full player, playing where it was.
  const land = useEffectEvent(() => {
    if (!playRoute && now) navigate(playPath(now.imdbId, now.key));
  });
  if (!now) return null;
  const params = new URLSearchParams(now.search);
  const close = () => navigate(over === "title" ? titlePath(now.imdbId) : libUrl);
  // lib.dom declares it always there; only Chromium has it.
  const dpip: DocumentPictureInPicture | undefined = desktop() ? undefined : window.documentPictureInPicture;
  const open = (reason: PipReason) => {
    if (!dpip) return;
    const v = host.querySelector("video");
    const ratio = v?.videoWidth ? v.videoHeight / v.videoWidth : 9 / 16;
    void attemptAsync("pip", dpip.requestWindow({ width: 480, height: Math.round(480 * ratio) })).map((w) => {
      copyStyles(w.document);
      w.addEventListener("pagehide", () => {
        setWin(undefined);
        land();
      });
      setWin(w);
      if (playing && pipLeavesPage(reason)) close();
    });
  };

  return (
    // Fades in once and stays black across the chunk load, the file fetch,
    // the player mounting and the next episode; the library underneath
    // never shows through. Off its route the same box shrinks into a
    // corner (the same <video>, still playing), or to nothing while the
    // browser's own floating window shows it. Not `duration-*`: it also sets
    // transition-duration, and a CSS transition on transform drags behind the
    // transform motion writes every frame.
    <m.div
      ref={box}
      layout
      layoutDependency={docked}
      transition={jump ? { duration: 0 } : snappy(DUR.page)}
      role={playRoute ? undefined : "region"}
      aria-label={playRoute ? undefined : "Mini player"}
      drag={playRoute || away ? false : "y"}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0, bottom: 0.6 }}
      onDragEnd={(_, info) => info.offset.y > 80 && setKept(undefined)}
      onLayoutAnimationComplete={() => !playing && refresh()}
      className={cn(
        "fixed z-(--z-popover) bg-scrim animate-in fade-in-0 animation-duration-(--duration-slow)",
        playRoute
          ? "inset-0"
          : away
            ? "right-4 bottom-4 size-px overflow-hidden opacity-0 pointer-events-none"
            : "right-4 bottom-4 w-[min(--spacing(80),100vw-var(--space-2xl))] overflow-hidden shadow-float shadow-scrim/60 ring-1 ring-scrim-foreground/10",
      )}
      style={{ borderRadius: playRoute ? 0 : 12 }} // token-exempt: motion keeps only a px radius round while it scales the box
    >
      {createPortal(
        <PortalContainer value={win?.document.body ?? null}>
          <Suspense fallback={<main className="absolute inset-0 bg-scrim" aria-busy />}>
            <PlayerPage
              key={`${now.imdbId}/${now.key}`}
              imdbId={now.imdbId}
              fileKey={now.key}
              hint={now.hint}
              start={params.has("t") ? Number(params.get("t")) : undefined}
              audio={params.has("a") ? Number(params.get("a")) : undefined}
              sub={params.has("s") ? params.get("s") || null : undefined}
              castTo={params.get("on") ?? undefined}
              mini={!playRoute}
              onPip={(on) => {
                setPip(on);
                if (!on) land();
              }}
              popOut={{ open: dpip ? open : undefined, leave: () => win?.close(), on: win !== undefined }}
              onExpand={() => navigate(playPath(now.imdbId, now.key))}
              onDismiss={() => setKept(undefined)}
              onProgress={(t) =>
                playRoute &&
                navigate(playPath(now.imdbId, now.key, { at: t }), { replace: true, state: window.history.state })
              }
              onClose={close}
              onPlay={(file, on) => {
                const path = playPath(now.imdbId, file.key, { on });
                if (playRoute) navigate(path, { replace: true, state: file });
                else setKept({ imdbId: now.imdbId, key: file.key, search: path.split("?")[1] ?? "", hint: file });
              }}
            />
          </Suspense>
        </PortalContainer>,
        host,
      )}
    </m.div>
  );
};
