import { type RA } from "@skoop/std/result";
import { ArrowUp, Check, Clock, EyeOff, MoreHorizontal, Play, Rss, TriangleAlert, Undo2 } from "lucide-react";
import * as m from "motion/react-m";
import { memo, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { ImdbSquare, onPoster, RtMark, TmdbMark } from "@/shared/Marks";
import { Poster, posterId } from "@/shared/Poster";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { scopeWords } from "@/title/AutoDialog";
import { seedOf } from "@/title/seed";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Progress } from "@/shared/ui/progress";
import { cn } from "@/shared/utils";
import { clock } from "@/player/labels";
import { nativeMenu } from "@/player/native";
import { isFailure } from "@/activity/dismissed";
import { cap, left, list, mbs, percent, runtime, years } from "@/shared/format";
import {
  type CardStatus,
  cardStatus,
  indexingFailed,
  isActive,
  partwayMark,
  playKey,
  targetKey,
  type Title,
  today,
} from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { useMe, usePrefs } from "@/prefs";
import { playPath, titlePath } from "@/routes";
import { refreshWatch, useWatch, markWatch, reportWatch } from "@/api/watch";
import { items } from "@/api/items";

const spring = { type: "spring", stiffness: 380, damping: 32, mass: 0.8 } as const;

const HOLD: Record<NonNullable<Extract<CardStatus, { kind: "download" }>["hold"]>, () => string> = {
  metadata: msg.fetching_metadata,
  paused: msg.paused,
  stalled: msg.stalled,
};
// The status bar's two lines: what is coming, then how far along it is.
const statusLines = (p: CardStatus) =>
  p.kind === "download"
    ? [
        p.what,
        (p.hold === "metadata"
          ? [HOLD.metadata()]
          : [
              percent(p.ratio),
              p.hold ? HOLD[p.hold]() : mbs(p.rate),
              !p.hold && p.left !== undefined ? msg.time_left({ time: left(p.left) }) : "",
            ]
        )
          .filter(Boolean)
          .join(" · "),
      ]
    : [
        msg.preparing_for_playback_progress(),
        [p.ratio === undefined ? "" : percent(p.ratio), p.count > 1 ? msg.files_count({ count: p.count }) : ""]
          .filter(Boolean)
          .join(" · "),
      ];

// A near-opaque plate rather than a gradient, so the words hold on any poster.
// The bar runs along its top edge, apart from the watched bar at the bottom.
const StatusBar = ({ p }: { p: CardStatus }) => {
  const [what, how] = statusLines(p);
  const hold = p.kind === "download" ? p.hold : undefined;
  const indeterminate = hold === "metadata" || p.ratio === undefined;
  return (
    <div className="absolute -inset-x-px -bottom-px bg-black/80 text-white glass-sm">
      <Progress
        value={indeterminate ? 100 : (p.ratio ?? 0) * 100}
        className={cn(
          "h-[3px] rounded-none bg-white/15",
          indeterminate && "animate-pulse [&>*]:bg-white/40",
          hold === "paused" && "[&>*]:bg-white/60",
          hold === "stalled" && "[&>*]:bg-warning",
        )}
      />
      <div className="px-2 pb-2 pt-1.5 leading-tight">
        <div className="truncate text-xs font-medium">{what}</div>
        {how && (
          <div
            className={cn(
              "mt-0.5 truncate text-[11px] tabular-nums text-white/70",
              hold === "stalled" && "text-warning",
            )}
          >
            {how}
          </div>
        )}
      </div>
    </div>
  );
};

// Shows on hover or focus within the card; the poster's bottom gradient sits underneath.
const REVEAL =
  "opacity-0 transition-[opacity,transform] duration-200 ease-out group-focus-within:opacity-100 group-hover:opacity-100";

// `t` keeps its identity across snapshots unless something shown here changed
// (model.ts merge).
export const TitleCard = memo(
  ({
    t,
    eager,
    resume = false,
    shared = true,
  }: {
    t: Title;
    eager?: boolean;
    // In the Continue watching row, which the menu can take the title off.
    resume?: boolean;
    // The poster flies to the title page; a second card for the same title must not compete for it.
    shared?: boolean;
  }) => {
    // The built-in player is preferred, so the card offers Play; otherwise
    // the player choice lives on the title page.
    const direct = usePrefs((p) => (p.player ?? "builtin") === "builtin");
    const watch = useWatch((s) => s.watch);
    // Rating sources to show on hover; unset = all.
    const show = useMe((s) => s.me?.ratings);
    const target = targetKey(t, watch);
    const key = direct ? playKey(t, watch) : undefined;
    const mark = partwayMark(t, watch, key);
    const row = watch?.rows.find((r) => r.imdbId === t.imdbId && r.key === target);
    // In the grid a show's menu marks the whole series; only Continue watching
    // stands for one episode. With something watched and nothing offered next,
    // the user is through everything on disk.
    const series = t.kind === "series" && !resume;
    const anyWatched = watch?.rows.some((r) => r.imdbId === t.imdbId && r.watched) ?? false;
    const seriesDone = anyWatched && watch?.next[t.imdbId] === undefined;
    // Episode names live only in the title's detail, so a Continue watching
    // card asks for it; the key alone is the caption until it lands.
    const [episodeTitle, setEpisodeTitle] = useState<string>();
    useEffect(() => {
      if (!resume || !target || target === "movie") return;
      let live = true;
      void items
        .get(t.imdbId)
        .map((d) => live && setEpisodeTitle(d.seasons.flatMap((s) => s.episodes).find((e) => e.key === target)?.title));
      return () => {
        live = false;
      };
    }, [resume, target, t.imdbId]);
    const put = async (p: RA<unknown>) => {
      await p.orTee((f) => toast.error(f.message));
      refreshWatch();
    };
    const what = key === undefined || key === "movie" ? t.title : msg.key_of_title({ key, title: t.title });
    // Warm what the click will need once the pointer settles, not on every pass
    // over the grid. A direct-play card skips the title page, so the player chunk
    // has to be fetched from here.
    const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
    const warm = () => {
      clearTimeout(hover.current);
      hover.current = setTimeout(() => {
        items.prefetch(t.imdbId);
        if (key) void import("@/player/PlayerPage");
      }, 150);
    };
    const cool = () => clearTimeout(hover.current);
    const p = cardStatus(t);
    const seeding = t.downloads.filter((j) => j.state === "imported").length;
    const failed = t.downloads.filter(isFailure);
    const following = t.follows.find((f) => f.state === "active");
    const waiting = following?.releasableAt && following.releasableAt > today();
    const incoming = !t.onDisk && t.downloads.some(isActive);
    const state = p
      ? list([p.kind === "download" ? msg.state_downloading() : "", ...statusLines(p)].filter(Boolean))
      : seeding
        ? msg.state_in_library_seeding()
        : t.onDisk
          ? msg.state_in_library()
          : following
            ? waiting
              ? msg.auto_download_from({ date: following.releasableAt ?? "" })
              : msg.auto_download_on()
            : "";
    const label = list(
      [
        t.title,
        String(t.year ?? ""),
        t.kind === "series" ? msg.series() : msg.movie(),
        state,
        mark?.duration ? msg.percent_watched({ percent: percent(mark.position / mark.duration) }) : "",
        failed.length ? msg.n_failed({ count: failed.length }) : "",
      ].filter(Boolean),
    );
    const actions =
      target === undefined
        ? []
        : [
            series &&
              !seriesDone && {
                id: "watched",
                label: msg.mark_watched(),
                Icon: Check,
                run: () => void put(markWatch(t.imdbId, { watched: true })),
              },
            series &&
              anyWatched && {
                id: "unwatched",
                label: msg.mark_unwatched(),
                Icon: Undo2,
                run: () => void put(markWatch(t.imdbId, { watched: false })),
              },
            !series &&
              !row?.watched && {
                id: "watched",
                label: msg.mark_watched(),
                Icon: Check,
                run: () => void put(reportWatch(t.imdbId, target, { watched: true })),
              },
            !series &&
              row && {
                id: "unwatched",
                label: row.watched ? msg.mark_unwatched() : msg.reset_progress(),
                Icon: Undo2,
                run: () => void put(reportWatch(t.imdbId, target, { watched: false })),
              },
            resume && {
              id: "hide",
              label: msg.hide(),
              Icon: EyeOff,
              run: () => void put(markWatch(t.imdbId, { hidden: true })),
            },
          ].filter((a) => a !== false && a !== undefined);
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
        onContextMenu={nativeMenu(actions)}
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
                    variant="glass"
                    role="img"
                    tip={
                      waiting
                        ? msg.auto_download_from({ date: following.releasableAt ?? "" })
                        : `${msg.auto_download()} · ${cap(scopeWords(following.scope))}`
                    }
                  >
                    {waiting ? <Clock className="size-3" /> : <Rss className="size-3" />}
                    {waiting && <span className="pr-0.5">{following.releasableAt?.slice(5)}</span>}
                  </Badge>
                )}
                {seeding > 0 && !p && (
                  <Badge
                    variant="glass"
                    role="img"
                    tip={`Seeding ${seeding} · In your library`}
                    className="text-success"
                  >
                    <ArrowUp className="size-3" />
                  </Badge>
                )}
                {failed.length > 0 && (
                  <Badge
                    variant="glass"
                    role="img"
                    tip={`${failed.length} failed · Open for details`}
                    className="text-destructive"
                  >
                    <TriangleAlert className="size-3" />
                  </Badge>
                )}
                {indexingFailed(t) && (
                  <Badge
                    variant="glass"
                    role="img"
                    tip="Indexing failed · Cannot be played in the browser"
                    className="text-destructive"
                  >
                    <TriangleAlert className="size-3" />
                  </Badge>
                )}
              </div>
            </div>

            {/* Clipped here rather than by the poster: the poster is its own compositing layer,
                and an overlay edge that has to land on exactly the same pixel row leaves a
                hairline of poster showing at fractional sizes. Overshoot by 1px and clip. */}
            <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg">
              {p && <StatusBar p={p} />}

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
        {target && (
          <span className="pointer-events-none absolute right-2 top-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="glass"
                  size="icon-xs"
                  aria-label={msg.more_for({ key: t.title })}
                  className={cn(
                    "pointer-events-auto size-6 rounded-full focus-visible:opacity-100 data-[state=open]:opacity-100",
                    REVEAL,
                  )}
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {actions.map((a) => (
                  <DropdownMenuItem key={a.id} onClick={a.run}>
                    <a.Icon aria-hidden className="size-4" /> {a.label}
                  </DropdownMenuItem>
                ))}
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
