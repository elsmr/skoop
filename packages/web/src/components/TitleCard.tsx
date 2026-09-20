import { ArrowUp, Check, Clock, EyeOff, Loader2, MoreHorizontal, Play, Rss, TriangleAlert, Undo2 } from "lucide-react";
import * as m from "motion/react-m";
import { memo, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { api, prefetchItem, type Res } from "@/api";
import { ImdbSquare, onPoster, RtMark, TmdbMark } from "@/components/Marks";
import { Poster, posterId } from "@/components/Poster";
import { Ring } from "@/components/Ring";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { scopeWords, seedOf } from "@/components/TitlePage";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { clock } from "@/player/labels";
import {
  indexingFailed,
  isActive,
  isFailure,
  list,
  mbs,
  partwayMark,
  percent,
  playKey,
  progress,
  runtime,
  targetKey,
  type Title,
  today,
  years,
} from "@/model";
import { m as msg } from "@/paraglide/messages";
import { playPath, titlePath } from "@/routes";
import type { RatingSource, WatchState } from "@skoop/api";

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
    ratings: show,
  }: {
    t: Title;
    direct: boolean;
    eager?: boolean;
    // Rating sources to show on hover; unset = all.
    ratings?: RatingSource[];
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
    // In the grid a show's menu marks the whole series; only Continue watching
    // stands for one episode. With something watched and nothing offered next,
    // the user is through everything on disk.
    const series = t.kind === "show" && !resume;
    const anyWatched = watch?.rows.some((r) => r.imdbId === t.imdbId && r.watched) ?? false;
    const seriesDone = anyWatched && watch?.next[t.imdbId] === undefined;
    // Episode names live only in the title's detail, so a Continue watching
    // card asks for it; the key alone is the caption until it lands.
    const [episodeTitle, setEpisodeTitle] = useState<string>();
    useEffect(() => {
      if (!resume || !target || target === "movie") return;
      let live = true;
      void api.item(t.imdbId).then((r) => {
        if (live && r.ok)
          setEpisodeTitle(r.data.seasons.flatMap((s) => s.episodes).find((e) => e.key === target)?.title);
      });
      return () => {
        live = false;
      };
    }, [resume, target, t.imdbId]);
    const put = async (p: Promise<Res<unknown>>) => {
      const r = await p;
      if (!r.ok) toast.error(r.error.message);
      onWatch?.();
    };
    const what = key === undefined || key === "movie" ? t.title : msg.key_of_title({ key, title: t.title });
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
        ? `${p.count > 1 ? msg.n_downloading({ count: p.count }) : msg.state_downloading()}, ${percent(p.ratio)}`
        : `${msg.indexing_for_playback()}${p.ratio === undefined ? "" : `, ${percent(p.ratio)}`}`
      : seeding
        ? msg.state_in_library_seeding()
        : t.onDisk
          ? msg.state_in_library()
          : following
            ? waiting
              ? msg.auto_download_from({ date: following.releasableAt ?? "" })
              : msg.auto_download_on().toLowerCase()
            : "";
    const label = list(
      [
        t.title,
        String(t.year ?? ""),
        t.kind === "show" ? msg.show().toLowerCase() : msg.movie().toLowerCase(),
        state,
        mark?.duration ? msg.percent_watched({ percent: percent(mark.position / mark.duration) }) : "",
        failed.length ? msg.n_failed({ count: failed.length }) : "",
      ].filter(Boolean),
    );
    const r = t.item?.ratings;
    const ratings = onPoster(show, r);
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
                        ? msg.auto_download_from({ date: following.releasableAt ?? "" })
                        : `${msg.auto_download().toLowerCase()} · ${scopeWords(following.scope)}`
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

            {/* Clipped here rather than by the poster: the poster is its own compositing layer,
                and an overlay edge that has to land on exactly the same pixel row leaves a
                hairline of poster showing at fractional sizes. Overshoot by 1px and clip. */}
            <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg">
              {p && (
                <div className="absolute -inset-x-px -bottom-px bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-6 text-[11px] text-white/80 tabular-nums">
                  {p.kind === "download"
                    ? `${p.count > 1 ? msg.n_downloading({ count: p.count }) : msg.state_downloading()}${p.rate ? ` · ${mbs(p.rate)}` : ""}`
                    : p.count > 1
                      ? msg.indexing_n_files({ count: p.count })
                      : msg.indexing_for_playback()}
                </div>
              )}

              {!p && (ratings.length > 0 || key) && (
                <div
                  className={cn(
                    "absolute -inset-x-px -bottom-px flex h-14 translate-y-1 items-end gap-3 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-2.5 pb-2 text-[11px] font-medium text-white group-focus-within:translate-y-0 group-hover:translate-y-0",
                    REVEAL,
                  )}
                >
                  {ratings.map((s) => (
                    <span key={s} className="flex items-center gap-1">
                      {s === "imdb" ? (
                        <ImdbSquare className="h-3.5" />
                      ) : s === "rottenTomatoes" ? (
                        <RtMark className="h-3.5" score={r?.rottenTomatoes} />
                      ) : (
                        <TmdbMark className="h-3.5" />
                      )}
                      <span className="tabular-nums">{s === "rottenTomatoes" ? `${r?.[s]}%` : r?.[s]?.toFixed(1)}</span>
                    </span>
                  ))}
                </div>
              )}

              {mark?.duration && (
                <span className="absolute -inset-x-px -bottom-px h-[3px] bg-white/30">
                  <span
                    className="block h-full bg-primary"
                    style={{ width: `${(100 * mark.position) / mark.duration}%` }}
                  />
                </span>
              )}
            </div>
          </div>
          <div aria-hidden className="mt-2 px-0.5">
            <div className="truncate text-sm font-medium leading-tight">{t.title}</div>
            <div className="truncate text-xs text-muted-foreground">
              {(t.kind === "movie"
                ? [t.year, runtime(t.item?.runtimeMin)]
                : resume
                  ? [target, episodeTitle]
                  : [
                      years(t.item ?? t, t.episodes?.latestAired),
                      t.episodes?.seasons && msg.n_seasons({ count: t.episodes.seasons }),
                    ]
              )
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
        </Link>

        {/* Siblings of the card link (anchors do not nest), laid over the poster. */}
        {onWatch && target && !p && (
          <span className="pointer-events-none absolute right-2 top-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="glass"
                  size="icon-xs"
                  aria-label={msg.more_for({ key: t.title })}
                  className={cn(
                    "pointer-events-auto rounded-full focus-visible:opacity-100 data-[state=open]:opacity-100",
                    REVEAL,
                  )}
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {series && !seriesDone && (
                  <DropdownMenuItem onClick={() => void put(api.watch.mark(t.imdbId, { watched: true }))}>
                    <Check aria-hidden className="size-4" /> {msg.mark_watched()}
                  </DropdownMenuItem>
                )}
                {series && anyWatched && (
                  <DropdownMenuItem onClick={() => void put(api.watch.mark(t.imdbId, { watched: false }))}>
                    <Undo2 aria-hidden className="size-4" /> {msg.mark_unwatched()}
                  </DropdownMenuItem>
                )}
                {!series && !row?.watched && (
                  <DropdownMenuItem onClick={() => void put(api.watch.report(t.imdbId, target, { watched: true }))}>
                    <Check aria-hidden className="size-4" /> {msg.mark_watched()}
                  </DropdownMenuItem>
                )}
                {!series && row && (
                  <DropdownMenuItem onClick={() => void put(api.watch.report(t.imdbId, target, { watched: false }))}>
                    <Undo2 aria-hidden className="size-4" /> {row.watched ? msg.mark_unwatched() : msg.reset_progress()}
                  </DropdownMenuItem>
                )}
                {resume && (
                  <DropdownMenuItem onClick={() => void put(api.watch.mark(t.imdbId, { hidden: true }))}>
                    <EyeOff aria-hidden className="size-4" /> {msg.hide()}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        )}
        {key && (
          <span className="pointer-events-none absolute inset-x-0 top-0 grid aspect-[2/3] place-items-center">
            {/* Opacity animates on the glass element itself: a translucent ancestor is a
                backdrop root and would hide the poster from the blur until fully opaque. */}
            <Button asChild variant="glass" className={cn("pointer-events-auto size-11 rounded-full", REVEAL)}>
              <Link
                href={playPath(t.imdbId, key)}
                state={seedOf(t)}
                aria-label={mark ? msg.resume_into({ time: clock(mark.position), what }) : `${msg.play()} ${what}`}
              >
                <Play className="ml-0.5 size-5 fill-current" />
              </Link>
            </Button>
          </span>
        )}
      </m.li>
    );
  },
);
