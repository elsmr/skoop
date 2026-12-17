import {
  Check,
  ChevronDown,
  Download,
  List as ListIcon,
  Loader2,
  MoreHorizontal,
  Play,
  Star,
  Trash2,
} from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { cn } from "@/shared/utils";
import { date, list, percent, runtime, some } from "@/shared/format";
import { isActive, today } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { ArrivalLine, arrivingPlays } from "./Arrival";
import { ChooseReleaseIcon } from "./ReleasePicker";
import { PlayItem, type PlayOption } from "./play";
import type { DownloadRow, Follow, ItemDetail, WatchView } from "@skoop/contract";
import { items } from "@/api/items";

type Season = ItemDetail["seasons"][number];
type Ep = Season["episodes"][number];

const aired = (e: Ep) => e.aired !== undefined && e.aired <= today();
// A download is still bringing it. An episode a pack has already delivered and
// import placed is owned while the pack goes on; that one has arrived.
const coming = (e: Ep) => e.active && !(e.owned && (e.progress ?? 0) >= 1);
// Complete in the client but not in the library yet: import has it.
const processing = (e: Ep) => (e.progress ?? 0) >= 1;
// No bytes yet (or no file list from the client): it is waiting, not busy.
const waiting = (e: Ep) => !e.progress;
const arrivingWords = (e: Ep) =>
  waiting(e)
    ? msg.state_waiting()
    : processing(e)
      ? msg.processing()
      : `${msg.state_downloading()} ${percent(e.progress ?? 0)}`;

// Whether a follow would bring the season back, read as plan/scope.ts reads its scope.
const followCovers = (f: Follow, s: Season) => {
  if (f.scope === "all") return true;
  const since = f.since;
  if (f.scope === "new") return since !== null && s.episodes.some((e) => e.aired === undefined || e.aired > since);
  const from = /^from:S(\d+)$/.exec(f.scope);
  if (from) return s.season >= Number(from[1]);
  const one = /^S(\d+)(?:E\d+)?$/.exec(f.scope);
  return one !== null && Number(one[1]) === s.season;
};

// What deleting a season does besides its files, as the daemon does it: downloads of the
// season or of one of its episodes are cancelled (named here), a whole-show download keeps
// going (it brings other seasons too), and a follow that would bring the season back skips it.
export const seasonDeletion = (s: Season, downloads: DownloadRow[], follows: Follow[]) => {
  const prefix = `S${String(s.season).padStart(2, "0")}`;
  const live = downloads.filter(isActive);
  return {
    cancelled: live.flatMap((j) =>
      j.episodeKey === prefix
        ? [msg.season_n({ n: s.season })]
        : j.episodeKey?.startsWith(`${prefix}E`)
          ? [j.episodeKey]
          : [],
    ),
    wholeShow: live.filter((j) => j.episodeKey === null).length,
    skips: follows.some((f) => f.state !== "done" && followCovers(f, s)),
  };
};

type Props = {
  imdbId: string;
  seasons: Season[];
  // This title's downloads and follows, for what deleting a season takes with it.
  downloads: DownloadRow[];
  follows: Follow[];
  busy?: string;
  // seasons/episode as the api takes them
  onAdd: (r: { seasons?: number[]; episode?: number }, key: string) => void;
  // Opens the release picker on one season or one episode of it.
  onChoose: (want: { season: number; episode?: number }) => void;
  onChanged: () => void;
  // Ways to play an episode, preferred first; empty when its file is not on disk.
  players?: (key: string) => PlayOption[];
  // The episode the Next up card shows, tagged so it is findable in the list.
  next?: string;
  // This user's rows for the title; absent means nothing watched.
  marks?: WatchView[];
  onMark?: (key: string, watched: boolean) => void;
  onMarkSeason?: (season: number, watched: boolean) => void;
};

// The bottom edge is a small scrubber: what of the file is here (while it
// downloads), and under the red where this user stopped.
const Still = ({
  e,
  dim,
  mark,
  arriving,
}: {
  e: Ep;
  dim: boolean;
  mark?: WatchView;
  arriving?: { share: number; ready: boolean };
}) => (
  <span
    aria-hidden
    className={cn(
      "relative grid aspect-video w-24 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-[10px] font-medium text-muted-foreground",
      dim && "grayscale",
    )}
  >
    E{String(e.episode).padStart(2, "0")}
    {e.still && <img src={e.still} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />}
    {mark?.watched && (
      <span className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-black/60 glass">
        <Check className="size-3 text-white" strokeWidth={3} />
      </span>
    )}
    {arriving && <ArrivalLine share={arriving.share} ready={arriving.ready} />}
    {mark && !mark.watched && mark.duration && (
      <span className={cn("absolute inset-x-0 bottom-0 h-0.5", !arriving && "bg-white/30")}>
        <span className="block h-full bg-primary" style={{ width: `${(100 * mark.position) / mark.duration}%` }} />
      </span>
    )}
  </span>
);

// One episode: still, number, title, then the facts that matter most; the
// visible actions are Play or Download and Choose release, the rest waits
// behind "…" on hover.
const Row = ({
  imdbId,
  season,
  e,
  busy,
  onAdd,
  onChoose,
  onChanged,
  players,
  isNext,
  mark,
  onMark,
}: { imdbId: string; season: number; e: Ep; busy?: string; mark?: WatchView; isNext: boolean } & Pick<
  Props,
  "onAdd" | "onChoose" | "onChanged" | "players" | "onMark"
>) => {
  const key = e.key;
  const remove = async () => {
    await items.removeEpisode(imdbId, e.key).match(
      (d) => toast(msg.deleted({ name: e.key }), { description: msg.files_count({ count: d.removed.length }) }),
      (f) => toast.error(f.message),
    );
    onChanged();
  };
  const isAired = aired(e);
  const options = players?.(e.key) ?? [];
  const first = options[0];
  // Offered for play: on disk, or downloading with its first seconds here. Such
  // a row reads like any watchable one; only the hairline says it is not all here.
  const plays = first !== undefined;
  const arriving = coming(e) ? { share: e.progress ?? 0, ready: plays } : undefined;
  const playsArriving = arriving?.ready ? arrivingPlays(arriving.share) : undefined;
  const facts = [runtime(e.runtimeMin), e.aired ? date(e.aired) : msg.tba()].filter(Boolean);
  const state = mark?.watched
    ? msg.state_watched()
    : e.owned
      ? msg.state_in_library()
      : e.active
        ? (playsArriving ?? arrivingWords(e))
        : isAired
          ? msg.state_missing()
          : msg.state_not_aired_yet();
  return (
    <li className={cn("group/ep py-2", !e.owned && !plays && "text-muted-foreground")}>
      <div className="flex items-center gap-3">
        {first ? (
          <PlayStill o={first} label={`${first.label} ${e.key}`} hint={playsArriving}>
            <Still e={e} dim={false} mark={mark} arriving={arriving} />
          </PlayStill>
        ) : (
          <Still e={e} dim={!e.owned} mark={mark} arriving={arriving} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 text-sm">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              E{String(e.episode).padStart(2, "0")}
            </span>
            <span className={cn("min-w-0 truncate", (e.owned || plays) && "font-medium text-foreground")}>
              {e.title ?? <span className="text-muted-foreground">{msg.untitled()}</span>}
            </span>
            {isNext && (
              <span className="shrink-0 rounded-[3px] border border-primary/50 px-1 text-[10px] font-medium text-primary">
                {msg.next_up()}
              </span>
            )}
            <span className="sr-only">, {state}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-x-2 text-xs text-muted-foreground">
            {e.rating !== undefined && (
              <span className="flex items-center gap-0.5 tabular-nums">
                <Star aria-hidden className="size-3 fill-current" />
                {e.rating.toFixed(1)}
              </span>
            )}
            {facts.map((f) => (
              <span key={f}>{f}</span>
            ))}
          </div>
        </div>
        {arriving ? (
          // Playable already: nothing to say beside the hairline. Otherwise a
          // quiet word for how far along it is; only the import spins.
          arriving.ready ? null : (
            <span aria-hidden className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
              {processing(e) && <Loader2 className="size-3.5 animate-spin" />}
              {waiting(e) || processing(e) ? arrivingWords(e) : percent(e.progress ?? 0)}
            </span>
          )
        ) : !e.owned && isAired ? (
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0"
            disabled={busy !== undefined}
            loading={busy === key}
            icon={<Download />}
            aria-label={msg.download_key({ key: e.key })}
            onClick={() => onAdd({ seasons: [season], episode: e.episode }, key)}
          >
            {msg.download()}
          </Button>
        ) : null}
        {!e.active && (e.owned || isAired) && (
          <ChooseReleaseIcon
            label={msg.choose_release_for({ name: e.key })}
            onClick={() => onChoose({ season, episode: e.episode })}
          />
        )}
        {e.owned && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-xs"
                variant="ghost"
                className="shrink-0 opacity-0 transition-opacity group-hover/ep:opacity-100 group-focus-within/ep:opacity-100 data-[state=open]:opacity-100"
                aria-label={msg.more_for({ key: e.key })}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {options.length > 1 && (
                <>
                  {options.map((o) => (
                    <PlayItem key={o.id} o={o} />
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              {e.owned && onMark && (
                <DropdownMenuItem onClick={() => onMark(e.key, !mark?.watched)}>
                  {mark?.watched ? msg.mark_unwatched() : msg.mark_watched()}
                </DropdownMenuItem>
              )}
              {e.owned && (
                <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
                  <Trash2 className="size-4" /> {msg.delete_episode()}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
};

// The still doubles as the play control for the preferred player. `hint`, on
// hover and keyboard focus, is for what the still alone does not say.
const PlayStill = ({
  o,
  label,
  hint,
  children,
}: {
  o: PlayOption;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) => {
  const cls = "relative shrink-0 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring";
  const overlay = (
    <span
      aria-hidden
      className="absolute inset-0 grid place-items-center rounded-md border border-white/10 bg-black/40 opacity-0 glass-sm transition-opacity group-hover/ep:opacity-100 group-focus-within/ep:opacity-100"
    >
      <Play className="size-5 fill-white text-white" />
    </span>
  );
  const control = o.href ? (
    <a
      href={o.href}
      target={o.id === "custom" ? undefined : "_blank"}
      rel="noreferrer"
      aria-label={label}
      className={cls}
    >
      {children}
      {overlay}
    </a>
  ) : (
    <button type="button" aria-label={label} onClick={o.run} className={cls}>
      {children}
      {overlay}
    </button>
  );
  return hint ? (
    <Tooltip>
      <TooltipTrigger asChild>{control}</TooltipTrigger>
      <TooltipContent side="bottom">{hint}</TooltipContent>
    </Tooltip>
  ) : (
    control
  );
};

// One section per season: a Download for what is missing and Choose release
// in the heading, the episodes underneath. Seasons with nothing on disk start collapsed, and so
// do fully watched ones while something else is left to watch.
export const Seasons = ({
  imdbId,
  seasons,
  downloads,
  follows,
  busy,
  onAdd,
  onChoose,
  onChanged,
  players,
  next,
  marks,
  onMark,
  onMarkSeason,
}: Props) => {
  const [closed, setClosed] = useState<Set<number>>(() => {
    const watched = (e: Ep) => marks?.some((r) => r.key === e.key && r.watched) ?? false;
    const unwatchedLeft = seasons.some((s) => s.episodes.some((e) => e.owned && !watched(e)));
    return new Set(
      seasons
        .filter((s) => {
          const owned = s.episodes.filter((e) => e.owned);
          return owned.length === 0 || (unwatchedLeft && owned.every(watched));
        })
        .map((s) => s.season),
    );
  });
  const [deleting, setDeleting] = useState<number>();
  const removeSeason = async (n: number) => {
    setDeleting(undefined);
    await items.removeSeason(imdbId, n).match(
      (d) =>
        toast(msg.deleted({ name: msg.season_n({ n }) }), {
          description: list(
            [
              msg.files_count({ count: d.removed.length }),
              d.abandoned ? msg.n_downloads_cancelled({ count: d.abandoned }) : "",
              (d.skipped ?? 0) > 0 ? msg.auto_download_skips_it() : "",
            ].filter(Boolean),
          ),
        }),
      (f) => toast.error(f.message),
    );
    onChanged();
  };
  const doomed = seasons.find((s) => s.season === deleting);
  const deletion = doomed && seasonDeletion(doomed, downloads, follows);
  const toggle = (n: number) =>
    setClosed((c) => (c.has(n) ? new Set([...c].filter((x) => x !== n)) : new Set([...c, n])));
  return (
    <div className="space-y-6">
      {seasons.map((s) => {
        const have = s.episodes.filter((e) => e.owned).length;
        const missing = s.episodes.filter((e) => !e.owned && !e.active && aired(e)).length;
        const inFlight = s.episodes.filter((e) => e.active);
        const arriving = s.episodes.filter(coming).length;
        const isOpen = !closed.has(s.season);
        // Unwatched is the offer only once every episode on disk is watched.
        const allWatched =
          have > 0 && s.episodes.every((e) => !e.owned || marks?.some((r) => r.key === e.key && r.watched));
        return (
          <section key={s.season} aria-label={msg.season_summary({ n: s.season, have, total: s.episodes.length })}>
            <div className="flex items-center gap-2 text-sm">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggle(s.season)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              >
                <ChevronDown
                  className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !isOpen && "-rotate-90")}
                />
                <h3 className="shrink-0 font-medium">{msg.season_n({ n: s.season })}</h3>
                <span className="truncate text-xs tabular-nums text-muted-foreground">
                  {[
                    `${have}/${s.episodes.length}`,
                    missing ? msg.n_missing({ count: missing }) : "",
                    arriving ? msg.n_arriving({ count: arriving }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
              {missing > 1 && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy !== undefined}
                  loading={busy === `s${s.season}`}
                  icon={<Download />}
                  aria-label={msg.download_missing_from_season({ count: missing, n: s.season })}
                  onClick={() => onAdd({ seasons: [s.season] }, `s${s.season}`)}
                >
                  {msg.download_n({ count: missing })}
                </Button>
              )}
              {s.episodes.some(aired) && (
                // On a phone the heading has no room for the words: the row's list icon instead.
                <Button
                  size="xs"
                  variant="ghost"
                  className="max-sm:size-7 max-sm:px-0"
                  icon={<ListIcon className="sm:hidden" />}
                  aria-label={msg.choose_release_for({ name: msg.season_n({ n: s.season }) })}
                  onClick={() => onChoose({ season: s.season })}
                >
                  <span className="max-sm:hidden">{msg.choose_release()}</span>
                </Button>
              )}
              {(have > 0 || inFlight.length > 0) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      className="shrink-0"
                      aria-label={msg.more_for_season({ n: s.season })}
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {have > 0 && onMarkSeason && (
                      <>
                        <DropdownMenuItem onClick={() => onMarkSeason(s.season, !allWatched)}>
                          {allWatched ? msg.mark_season_unwatched() : msg.mark_season_watched()}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    <DropdownMenuItem variant="destructive" onClick={() => setDeleting(s.season)}>
                      <Trash2 className="size-4" /> {msg.delete_season()}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            <AnimatePresence initial={false}>
              {isOpen && (
                <m.ul
                  key="list"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ type: "spring", stiffness: 300, damping: 30 }}
                  className="mt-1 divide-y overflow-hidden pl-1"
                >
                  {s.episodes.map((e) => (
                    <Row
                      key={e.key}
                      imdbId={imdbId}
                      season={s.season}
                      e={e}
                      busy={busy}
                      onAdd={onAdd}
                      onChoose={onChoose}
                      onChanged={onChanged}
                      players={players}
                      isNext={e.key === next}
                      mark={marks?.find((r) => r.key === e.key)}
                      onMark={onMark}
                    />
                  ))}
                </m.ul>
              )}
            </AnimatePresence>
          </section>
        );
      })}
      <Dialog open={doomed !== undefined} onOpenChange={(o) => !o && setDeleting(undefined)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{msg.delete_season_q({ n: deleting ?? 0 })}</DialogTitle>
            <DialogDescription>
              {[
                doomed?.episodes.some((e) => e.owned)
                  ? msg.delete_season_files({ count: doomed.episodes.filter((e) => e.owned).length })
                  : "",
                deletion?.cancelled.length
                  ? msg.delete_season_cancels({
                      count: deletion.cancelled.length,
                      list: some(deletion.cancelled, 3),
                    })
                  : "",
                deletion?.wholeShow ? msg.delete_season_whole_show_keeps({ count: deletion.wholeShow }) : "",
                deletion?.skips ? msg.delete_season_follow_skips() : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(undefined)}>
              {msg.cancel()}
            </Button>
            <Button
              variant="destructive"
              icon={<Trash2 />}
              onClick={() => deleting !== undefined && void removeSeason(deleting)}
            >
              {msg.delete()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
