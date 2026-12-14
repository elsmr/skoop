import * as m from "motion/react-m";
import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { cn } from "@/shared/utils";
import { PLAY_ROUTE, playPath, TITLE_ROUTE, titlePath } from "@/routes";
import type { MediaFile } from "@skoop/contract";
import { refreshWatch, useWatch } from "@/api/watch";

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
  // The player reports as it goes; the title page underneath catches up when it
  // closes. A page loaded straight onto the player still needs its saved position.
  const playing = playRoute !== null;
  const refresh = useEffectEvent(() => {
    if (!playing || watch === undefined) refreshWatch();
  });
  useEffect(() => refresh(), [playing]);
  // What plays. On its route it is the route; off it, what the route last
  // named, kept while the corner (or the browser's own floating window)
  // shows it. `search` is the opener's word (?t= ?a= ?s= ?on=), read on
  // mount only, so it is frozen with the file rather than followed.
  // `corner` is set only by the player's own control: any other way off the
  // route stops playback.
  const [kept, setKept] = useState<{
    imdbId: string;
    key: string;
    search: string;
    hint?: MediaFile;
    corner?: boolean;
  }>();
  const [pip, setPip] = useState(false);
  if (playRoute && (kept?.imdbId !== playRoute.imdbId || kept.key !== playRoute.key))
    setKept({ imdbId: playRoute.imdbId, key: playRoute.key, search });
  else if (playRoute && kept?.corner) setKept({ ...kept, corner: false });
  const now = playRoute
    ? { imdbId: playRoute.imdbId, key: playRoute.key, search: kept?.key === playRoute.key ? kept.search : search }
    : kept?.corner || pip
      ? kept
      : undefined;
  // Unmounted is forgotten: the next visit to the same file reads its own search.
  if (!now && kept) setKept(undefined);
  if (!now) return null;
  const back = () => navigate(over === "title" ? titlePath(now.imdbId) : libUrl);
  const params = new URLSearchParams(now.search);

  return (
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
          start={params.has("t") ? Number(params.get("t")) : undefined}
          audio={params.has("a") ? Number(params.get("a")) : undefined}
          sub={params.has("s") ? params.get("s") || null : undefined}
          castTo={params.get("on") ?? undefined}
          mini={!playRoute}
          onPip={setPip}
          onExpand={() => navigate(playPath(now.imdbId, now.key))}
          onDismiss={() => setKept(undefined)}
          onProgress={(t) =>
            playRoute &&
            navigate(playPath(now.imdbId, now.key, { at: t }), { replace: true, state: window.history.state })
          }
          onClose={back}
          onMinimize={() => {
            setKept({ ...now, corner: true });
            back();
          }}
          onPlay={(file) =>
            playRoute
              ? navigate(playPath(now.imdbId, file.key), { replace: true, state: file })
              : setKept({ imdbId: now.imdbId, key: file.key, search: "", hint: file, corner: true })
          }
        />
      </Suspense>
    </m.div>
  );
};
