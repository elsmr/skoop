import { ArrowUp, Clock, Loader2, Play, Rss, SlidersHorizontal, TriangleAlert } from "lucide-react";
import * as m from "motion/react-m";
import { memo, useRef } from "react";
import { Link } from "wouter";
import { prefetchItem } from "@/api";
import { ImdbSquare, RtMark } from "@/components/Marks";
import { Poster, posterId } from "@/components/Poster";
import { Ring } from "@/components/Ring";
import { scopeWords, seedOf } from "@/components/TitlePage";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { indexingFailed, isActive, isFailure, mbs, playKey, progress, runtime, type Title, today } from "@/model";
import { playPath, titlePath } from "@/routes";

const Badge = ({ className, children, tip }: { className?: string; children: React.ReactNode; tip: string }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span
        role="img"
        aria-label={tip}
        className={cn(
          "flex h-6 items-center gap-1 rounded-full bg-black/75 px-1.5 text-[11px] font-medium text-white/90 glass",
          className,
        )}
      >
        {children}
      </span>
    </TooltipTrigger>
    <TooltipContent side="bottom">{tip}</TooltipContent>
  </Tooltip>
);

const spring = { type: "spring", stiffness: 380, damping: 32, mass: 0.8 } as const;

// Shows on hover or focus within the card; the poster's bottom gradient sits underneath.
const REVEAL =
  "opacity-0 transition-[opacity,transform] duration-200 ease-out group-focus-within:opacity-100 group-hover:opacity-100";

// `t` keeps its identity across snapshots unless something shown here changed
// (model.ts merge). `direct`: the built-in player is preferred, so the card
// plays; otherwise it opens the title, where the player choice lives.
export const TitleCard = memo(({ t, direct, eager }: { t: Title; direct: boolean; eager?: boolean }) => {
  const key = direct ? playKey(t) : undefined;
  // Warm what the click will need once the pointer settles, not on every pass
  // over the grid. A direct-play card skips the title page, so the player chunk
  // has to be fetched from here.
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  const warm = () => {
    clearTimeout(hover.current);
    hover.current = setTimeout(() => {
      prefetchItem(t.imdbId);
      if (key) void import("@/player/Player");
    }, 150);
  };
  const cool = () => clearTimeout(hover.current);
  const p = progress(t);
  const seeding = t.jobs.filter((j) => j.state === "imported").length;
  const failed = t.jobs.filter(isFailure);
  const following = t.follows.find((f) => f.state === "active");
  const waiting = following?.releasableAt && following.releasableAt > today();
  const incoming = !t.onDisk && t.jobs.some(isActive);
  const state = p
    ? p.kind === "download"
      ? `${p.count > 1 ? `${p.count} downloading` : "downloading"}, ${Math.round(p.ratio * 100)}%`
      : `indexing for playback${p.ratio === undefined ? "" : `, ${Math.round(p.ratio * 100)}%`}`
    : seeding
      ? "in library, seeding"
      : t.onDisk
        ? "in library"
        : following
          ? waiting
            ? `auto-download from ${following.releasableAt}`
            : "auto-download on"
          : "";
  const label = [
    t.title,
    t.year,
    t.kind === "show" ? "show" : "movie",
    state,
    failed.length ? `${failed.length} failed` : "",
    key ? (key === "movie" ? "play" : `play ${key}`) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const ratings = t.item?.ratings;
  const hasRatings = ratings?.imdb !== undefined || ratings?.rottenTomatoes !== undefined;
  return (
    <m.li
      layout
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
      whileHover={{ scale: 1.03, y: -2 }}
      whileTap={{ scale: 0.99 }}
      transition={spring}
      tabIndex={-1}
      className="group relative"
      onPointerEnter={warm}
      onPointerLeave={cool}
      onFocus={warm}
      onBlur={cool}
    >
      <Link
        href={key ? playPath(t.imdbId, key) : titlePath(t.imdbId)}
        state={seedOf(t)}
        data-card
        aria-label={label}
        className="block w-full rounded-lg text-left outline-none"
      >
        {/* Overlays are placed against the poster, not the caption below it. */}
        <div className="relative">
          <Poster
            imdbId={t.imdbId}
            title={t.title}
            src={t.poster}
            pending={t.pending}
            dim={incoming}
            layoutId={posterId(t.imdbId)}
            eager={eager}
          />

          {key && (
            <span aria-hidden className={cn("absolute inset-0 grid place-items-center", REVEAL)}>
              <span className="grid size-11 place-items-center rounded-full bg-black/70 text-white shadow-lg glass">
                <Play className="ml-0.5 size-5 fill-current" />
              </span>
            </span>
          )}

          <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-1">
            <div className="flex flex-wrap gap-1">
              {following && (
                <Badge
                  tip={
                    waiting
                      ? `auto-download from ${following.releasableAt}`
                      : `auto-download · ${scopeWords(following.scope)}`
                  }
                >
                  {waiting ? <Clock className="size-3" /> : <Rss className="size-3" />}
                  {waiting && <span className="pr-0.5">{following.releasableAt?.slice(5)}</span>}
                </Badge>
              )}
              {seeding > 0 && !p && (
                <Badge tip={`seeding ${seeding} · in your library`} className="text-success">
                  <ArrowUp className="size-3" />
                </Badge>
              )}
              {failed.length > 0 && (
                <Badge tip={`${failed.length} failed · open for details`} className="text-destructive">
                  <TriangleAlert className="size-3" />
                </Badge>
              )}
              {indexingFailed(t) && (
                <Badge tip="indexing failed · cannot be played in the browser" className="text-destructive">
                  <TriangleAlert className="size-3" />
                </Badge>
              )}
            </div>
            {p && (
              <div className="relative grid place-items-center text-info">
                {p.ratio === undefined ? (
                  <Loader2 className="size-9 animate-spin p-1.5 text-white/80" />
                ) : (
                  <>
                    <Ring ratio={p.ratio} />
                    <span className="absolute text-[10px] font-semibold tabular-nums text-white">
                      {Math.round(p.ratio * 100)}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          {p && (
            <div
              aria-hidden
              className="absolute inset-x-0 bottom-0 rounded-b-lg bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-6 text-[11px] text-white/80 tabular-nums"
            >
              {p.kind === "download"
                ? `${p.count > 1 ? `${p.count} downloading` : "downloading"}${p.rate ? ` · ${mbs(p.rate)}` : ""}`
                : p.count > 1
                  ? `indexing ${p.count} files`
                  : "indexing for playback"}
            </div>
          )}

          {!p && (hasRatings || key) && (
            <div
              aria-hidden
              className={cn(
                "pointer-events-none absolute inset-x-0 bottom-0 flex h-14 translate-y-1 items-end gap-3 rounded-b-lg bg-gradient-to-t from-black/85 via-black/50 to-transparent px-2.5 pb-2 text-[11px] font-medium text-white group-focus-within:translate-y-0 group-hover:translate-y-0",
                REVEAL,
              )}
            >
              {ratings?.imdb !== undefined && (
                <span className="flex items-center gap-1">
                  <ImdbSquare className="h-3.5" />
                  <span className="tabular-nums">{ratings.imdb.toFixed(1)}</span>
                </span>
              )}
              {ratings?.rottenTomatoes !== undefined && (
                <span className="flex items-center gap-1">
                  <RtMark className="h-3.5" score={ratings.rottenTomatoes} />
                  <span className="tabular-nums">{ratings.rottenTomatoes}%</span>
                </span>
              )}
            </div>
          )}
        </div>
        <div aria-hidden className="mt-2 px-0.5">
          <div className="truncate text-sm font-medium leading-tight">{t.title}</div>
          <div className="truncate text-xs text-muted-foreground">
            {[t.year, t.kind === "movie" ? runtime(t.item?.runtimeMin) : undefined].filter(Boolean).join(" · ")}
          </div>
        </div>
      </Link>

      {key && !p && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href={titlePath(t.imdbId)}
              state={seedOf(t)}
              aria-label={`Manage ${t.title}`}
              className={cn(
                "absolute right-2 bottom-[calc(2.75rem+0.5rem)] grid size-7 place-items-center rounded-full bg-black/70 text-white/90 glass outline-none hover:bg-black/90 hover:text-white focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring",
                REVEAL,
              )}
            >
              <SlidersHorizontal className="size-3.5" />
            </Link>
          </TooltipTrigger>
          <TooltipContent side="bottom">Manage</TooltipContent>
        </Tooltip>
      )}
    </m.li>
  );
});
