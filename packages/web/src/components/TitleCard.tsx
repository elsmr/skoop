import { ArrowUp, Check, Clock, EyeOff, Loader2, MoreHorizontal, Play, Rss, TriangleAlert, Undo2 } from "lucide-react";
import * as m from "motion/react-m";
import { memo, useRef } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { api, prefetchItem, type Res } from "@/api";
import { ImdbSquare, RtMark } from "@/components/Marks";
import { Poster, posterId } from "@/components/Poster";
import { Ring } from "@/components/Ring";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { scopeWords, seedOf } from "@/components/TitlePage";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { clock } from "@/player/labels";
import {
  indexingFailed,
  isActive,
  isFailure,
  mbs,
  partwayMark,
  playKey,
  progress,
  runtime,
  targetKey,
  type Title,
  today,
} from "@/model";
import { playPath, titlePath } from "@/routes";
import type { WatchState } from "@skoop/api";

const Badge = ({ className, children, tip }: { className?: string; children: React.ReactNode; tip: string }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span
        role="img"
        aria-label={tip}
        className={cn(
          "flex h-6 items-center gap-1 rounded-full bg-black/55 px-1.5 text-[11px] font-medium text-white/90 glass",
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
// offers Play; otherwise the player choice lives on the title page.
export const TitleCard = memo(
  ({
    t,
    direct,
    eager,
    watch,
    onWatch,
    resume = false,
    shared = true,
  }: {
    t: Title;
    direct: boolean;
    eager?: boolean;
    watch?: WatchState;
    // Called after a mark from the card's menu; without it there is no menu.
    onWatch?: () => void;
    // In the Continue watching row, which the menu can take the title off.
    resume?: boolean;
    // The poster flies to the title page; a second card for the same title must not compete for it.
    shared?: boolean;
  }) => {
    const target = targetKey(t, watch);
    const key = direct ? playKey(t, watch) : undefined;
    const mark = partwayMark(t, watch, key);
    const row = watch?.rows.find((r) => r.imdbId === t.imdbId && r.key === target);
    const put = async (p: Promise<Res<unknown>>) => {
      const r = await p;
      if (!r.ok) toast.error(r.error.message);
      onWatch?.();
    };
    const episode = target === "movie" ? "" : ` ${target}`;
    const what = key === "movie" ? t.title : `${key} of ${t.title}`;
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
      mark?.duration ? `${Math.round((100 * mark.position) / mark.duration)}% watched` : "",
      failed.length ? `${failed.length} failed` : "",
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
          href={titlePath(t.imdbId)}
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
              layoutId={shared ? posterId(t.imdbId) : undefined}
              eager={eager}
            />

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
                <div className="relative grid place-items-center text-primary">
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

            {mark?.duration && (
              <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden rounded-b-lg bg-white/30">
                <span
                  className="block h-full bg-primary"
                  style={{ width: `${(100 * mark.position) / mark.duration}%` }}
                />
              </span>
            )}
          </div>
          <div aria-hidden className="mt-2 px-0.5">
            <div className="truncate text-sm font-medium leading-tight">{t.title}</div>
            <div className="truncate text-xs text-muted-foreground">
              {[t.year, t.kind === "movie" ? runtime(t.item?.runtimeMin) : undefined].filter(Boolean).join(" · ")}
            </div>
          </div>
        </Link>

        {/* Siblings of the card link (anchors do not nest), laid over the poster. */}
        {onWatch && target && !p && (
          <span className="pointer-events-none absolute right-2 top-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`More for ${t.title}`}
                  className={cn(
                    "pointer-events-auto grid size-6 place-items-center rounded-full bg-black/40 text-white/80 glass outline-none hover:text-white focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:opacity-100",
                    REVEAL,
                  )}
                >
                  <MoreHorizontal className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {!row?.watched && (
                  <DropdownMenuItem onClick={() => void put(api.watch.report(t.imdbId, target, { watched: true }))}>
                    <Check aria-hidden className="size-4" /> Mark{episode} watched
                  </DropdownMenuItem>
                )}
                {row && (
                  <DropdownMenuItem onClick={() => void put(api.watch.report(t.imdbId, target, { watched: false }))}>
                    <Undo2 aria-hidden className="size-4" />{" "}
                    {row.watched ? `Mark${episode} unwatched` : "Reset progress"}
                  </DropdownMenuItem>
                )}
                {resume && (
                  <DropdownMenuItem onClick={() => void put(api.watch.mark(t.imdbId, { hidden: true }))}>
                    <EyeOff aria-hidden className="size-4" /> Remove from Continue watching
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        )}
        {key && (
          <span className="pointer-events-none absolute inset-x-0 top-0 grid aspect-[2/3] place-items-center">
            <span className={cn("flex flex-col items-center gap-1.5", REVEAL)}>
              <Link
                href={playPath(t.imdbId, key)}
                state={seedOf(t)}
                aria-label={`${mark ? `Resume ${clock(mark.position)} into` : "Play"} ${what}`}
                className="pointer-events-auto grid size-11 place-items-center rounded-full bg-black/40 text-white shadow-lg glass outline-none hover:bg-black/75 focus-visible:ring-1 focus-visible:ring-ring"
              >
                <Play className="ml-0.5 size-5 fill-current" />
              </Link>
            </span>
          </span>
        )}
      </m.li>
    );
  },
);
