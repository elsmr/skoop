import { Check, Download, List as ListIcon, Play, Trash2, Undo2, MoreHorizontal } from "lucide-react";
import * as m from "motion/react-m";
import { useId, useState } from "react";
import {
  toast,
  Button,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ConfirmDialog,
  Art,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DUR,
  EASE,
  IconButton,
  cn,
  ProgressLine,
} from "@skoop/ui";
import { can } from "@/auth/session";
import { date, list, percent, runtime, shortKey, some } from "@/shared/format";
import { isActive, today } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { arrivingPlays } from "./Arrival";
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
          ? [shortKey(j.episodeKey)]
          : [],
    ),
    wholeShow: live.filter((j) => j.episodeKey === null).length,
    skips: follows.some((f) => f.state !== "done" && followCovers(f, s)),
  };
};

// The tabs in the order to watch them: the specials after the rest.
export const specialsLast = (seasons: Season[]) =>
  seasons.toSorted((a, b) => Number(a.season === 0) - Number(b.season === 0));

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
  // The episode the hero's Play button plays; its still carries the play glyph.
  next?: string;
  // This user's rows for the title; absent means nothing watched.
  marks?: WatchView[];
  onMark?: (key: string, watched: boolean) => void;
  onMarkSeason?: (season: number, watched: boolean) => void;
  // Nothing of the title is in the library: its episodes are not missing, just not here.
  catalogue?: boolean;
};

// What the row says under its title; nothing for an episode simply there to watch.
const stateWords = (e: Ep, plays: boolean, catalogue?: boolean) =>
  coming(e)
    ? plays
      ? arrivingPlays(e.progress ?? 0)
      : arrivingWords(e)
    : e.owned
      ? undefined
      : aired(e)
        ? catalogue
          ? msg.title_ep_not_in_library()
          : msg.state_missing()
        : e.aired
          ? msg.title_airs({ date: date(e.aired) })
          : msg.state_not_aired_yet();

// The still's bottom edge: blue as far as a download has come, else red as
// far as this user watched (all of it once watched).
const Line = ({ e, mark }: { e: Ep; mark?: WatchView }) => {
  const watched = mark?.watched ? 1 : mark?.duration ? mark.position / mark.duration : 0;
  const share = coming(e) ? (e.progress ?? 0) : watched;
  return share > 0 ? (
    <ProgressLine
      value={share}
      tone={coming(e) ? "download" : "watch"}
      over="art"
      className="absolute inset-x-0 bottom-0 rounded-none"
    />
  ) : null;
};

// One episode as streaming services list them: number, still, title and
// runtime, two lines of synopsis, and ⋯. The row plays it when it can; the
// next one to watch differs only by the play glyph resting on its still.
const Row = ({
  imdbId,
  season,
  e,
  i,
  busy,
  onAdd,
  onChoose,
  onChanged,
  players,
  isNext,
  mark,
  onMark,
  catalogue,
}: { imdbId: string; season: number; e: Ep; i: number; busy?: string; mark?: WatchView; isNext: boolean } & Pick<
  Props,
  "onAdd" | "onChoose" | "onChanged" | "players" | "onMark" | "catalogue"
>) => {
  const remove = async () => {
    await items.removeEpisode(imdbId, e.key).match(
      (d) =>
        toast(msg.deleted({ name: shortKey(e.key) }), { description: msg.files_count({ count: d.removed.length }) }),
      (f) => toast.error(f.message),
    );
    onChanged();
  };
  const [confirming, setConfirming] = useState(false);
  const manage = can("downloads:write");
  const options = players?.(e.key) ?? [];
  const first = options[0];
  const plays = first !== undefined;
  const words = stateWords(e, plays, catalogue);
  const off = !plays && !e.owned;
  const fetchable = manage && !e.active && !e.owned && aired(e);
  const choosable = manage && !e.active && (e.owned || aired(e));
  // The row's content names its Play button; the overview describes it rather than lengthening the name.
  const about = useId();
  const body = (
    <>
      {first && (
        <span className="sr-only">
          {first.label} {shortKey(e.key)},{" "}
        </span>
      )}
      <span aria-hidden className="text-center text-body text-muted-foreground tabular-nums max-md:hidden">
        {e.episode}
      </span>
      <Art src={e.still} radius="md" className={cn("shadow-raised", off && "*:[img]:brightness-75 *:[img]:grayscale")}>
        {!e.still && (
          <span aria-hidden className="absolute top-1.5 left-2 font-mono text-2xs text-muted-foreground">
            {shortKey(e.key)}
          </span>
        )}
        {plays && (
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 m-auto grid size-10 place-items-center rounded-full border-2 border-scrim-foreground bg-scrim/55 text-scrim-foreground transition-[opacity,scale] duration-(--duration-base) ease-out",
              isNext
                ? "opacity-100"
                : "scale-92 opacity-0 group-hover/ep:scale-100 group-hover/ep:opacity-100 group-has-[:focus-visible]/ep:scale-100 group-has-[:focus-visible]/ep:opacity-100",
            )}
          >
            <Play className="size-4 fill-current" />
          </span>
        )}
        <Line e={e} mark={mark} />
      </Art>
      <span className="min-w-0">
        <span className="flex flex-col md:flex-row md:items-baseline md:justify-between md:gap-4">
          <span className={cn("text-body font-medium", off && "text-muted-foreground")}>
            <span aria-hidden className="text-muted-foreground md:hidden">
              {e.episode}.{" "}
            </span>
            {e.title ?? msg.untitled()}
          </span>
          {e.runtimeMin !== undefined && (
            <span className="text-meta whitespace-nowrap text-muted-foreground">{runtime(e.runtimeMin)}</span>
          )}
        </span>
        {words && (
          <span
            className={cn("block text-meta", coming(e) && !waiting(e) ? "text-foreground" : "text-muted-foreground")}
          >
            {words}
          </span>
        )}
        {e.overview && (
          <span id={about} aria-hidden className="mt-1 line-clamp-1 text-meta text-muted-foreground md:line-clamp-2">
            {e.overview}
          </span>
        )}
      </span>
    </>
  );
  const area =
    "col-span-2 grid grid-cols-subgrid items-start rounded-lg text-left outline-none focus-visible:ring-1 focus-visible:ring-ring md:col-span-3 md:items-center";
  return (
    <m.li
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DUR.base, ease: EASE.emphDec, delay: Math.min(i, 4) * 0.035 }}
      className={cn(
        "group/ep grid grid-cols-[--spacing(30)_minmax(0,1fr)_--spacing(8)] gap-x-3 rounded-lg py-2 transition-colors md:grid-cols-[--spacing(7)_--spacing(42)_minmax(0,1fr)_--spacing(8)] md:gap-x-4 md:p-2.5 md:hover:bg-muted",
      )}
    >
      {first?.href ? (
        <a
          href={first.href}
          target={first.id === "custom" ? undefined : "_blank"}
          rel="noreferrer"
          aria-describedby={e.overview ? about : undefined}
          className={area}
        >
          {body}
        </a>
      ) : first ? (
        <button type="button" onClick={first.run} aria-describedby={e.overview ? about : undefined} className={area}>
          {body}
        </button>
      ) : (
        <div className={area}>{body}</div>
      )}
      {(options.length > 1 || (e.owned && onMark) || fetchable || choosable || (e.owned && manage)) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              size="sm"
              className="text-muted-foreground opacity-0 transition-opacity group-hover/ep:opacity-100 group-has-[:focus-visible]/ep:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100 md:self-center"
              label={msg.more_for({ key: shortKey(e.key) })}
            >
              <MoreHorizontal aria-hidden />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {options.length > 1 && (
              <>
                {options.map((o) => (
                  <PlayItem key={o.id} o={o} />
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            {e.owned && onMark && !mark?.watched && (
              <DropdownMenuItem onClick={() => onMark(e.key, true)}>
                <Check className="size-4" /> {msg.mark_watched()}
              </DropdownMenuItem>
            )}
            {e.owned && onMark && (mark?.watched || (mark?.position ?? 0) > 0) && (
              <DropdownMenuItem onClick={() => onMark(e.key, false)}>
                <Undo2 className="size-4" /> {msg.mark_unwatched()}
              </DropdownMenuItem>
            )}
            {fetchable && (
              <DropdownMenuItem
                disabled={busy !== undefined}
                onClick={() => onAdd({ seasons: [season], episode: e.episode }, e.key)}
              >
                <Download className="size-4" /> {msg.download()}
              </DropdownMenuItem>
            )}
            {choosable && (
              <DropdownMenuItem onClick={() => onChoose({ season, episode: e.episode })}>
                <ListIcon className="size-4" /> {msg.choose_release()}
              </DropdownMenuItem>
            )}
            {e.owned && manage && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                  <Trash2 className="size-4" /> {msg.delete_episode()}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        icon={<Trash2 />}
        title={msg.delete_title_q({ title: shortKey(e.key) })}
        description={msg.delete_episode_file()}
        cancel={msg.cancel()}
        confirm={msg.delete()}
        onConfirm={() => void remove()}
      />
    </m.li>
  );
};

// The season to open on: the one holding the next episode, else the first with
// anything on disk, else the first.
const startSeason = (seasons: Season[], next?: string) =>
  (
    seasons.find((s) => s.episodes.some((e) => e.key === next)) ??
    seasons.find((s) => s.episodes.some((e) => e.owned)) ??
    seasons[0]
  )?.season;

// The episodes of one season at a time, pills to switch; what applies to the
// whole season sits at the right of the pills.
export const Seasons = ({
  imdbId,
  seasons: listed,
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
  catalogue,
}: Props) => {
  const seasons = specialsLast(listed);
  const [picked, setPicked] = useState(() => startSeason(seasons, next));
  const s = seasons.find((x) => x.season === picked) ?? seasons[0];
  const [deleting, setDeleting] = useState<number>();
  const manage = can("downloads:write");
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
  const doomed = seasons.find((x) => x.season === deleting);
  const deletion = doomed && seasonDeletion(doomed, downloads, follows);
  if (!s) return null;
  const have = s.episodes.filter((e) => e.owned).length;
  const missing = s.episodes.filter((e) => !e.owned && !e.active && aired(e)).length;
  const inFlight = s.episodes.some((e) => e.active);
  // Unwatched is the offer only once every episode on disk is watched.
  const allWatched = have > 0 && s.episodes.every((e) => !e.owned || marks?.some((r) => r.key === e.key && r.watched));
  const seasonMenu = (have > 0 && onMarkSeason) || (manage && (s.episodes.some(aired) || have > 0 || inFlight));
  const episodes = (
    <ul key={s.season}>
      {s.episodes.map((e, i) => (
        <Row
          key={e.key}
          imdbId={imdbId}
          season={s.season}
          e={e}
          i={i}
          busy={busy}
          onAdd={onAdd}
          onChoose={onChoose}
          onChanged={onChanged}
          players={players}
          isNext={e.key === next}
          mark={marks?.find((r) => r.key === e.key)}
          onMark={onMark}
          catalogue={catalogue}
        />
      ))}
    </ul>
  );
  return (
    <Tabs
      role="region"
      aria-label={msg.season_summary({ n: s.season, have, total: s.episodes.length })}
      value={String(s.season)}
      onValueChange={(v) => setPicked(Number(v))}
      className="block"
    >
      <div className="mb-1.5 flex items-center gap-2 md:px-3">
        {seasons.length > 1 ? (
          <>
            <h2 className="sr-only">{msg.title_episodes()}</h2>
            <TabsList label={msg.title_episodes()} className="min-w-0 flex-1 gap-1.5 overflow-x-auto">
              {seasons.map((x) => (
                <TabsTrigger key={x.season} value={String(x.season)} size="sm">
                  {x.season === 0 ? msg.specials() : msg.season_n({ n: x.season })}
                </TabsTrigger>
              ))}
            </TabsList>
          </>
        ) : (
          <h2 className="flex-1 text-title font-medium">{msg.title_episodes()}</h2>
        )}
        {manage && missing > 0 && (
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
        {seasonMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                size="sm"
                className="shrink-0 text-muted-foreground"
                label={msg.more_for_season({ n: s.season })}
              >
                <MoreHorizontal aria-hidden />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {have > 0 && onMarkSeason && (
                <DropdownMenuItem onClick={() => onMarkSeason(s.season, !allWatched)}>
                  {allWatched ? <Undo2 className="size-4" /> : <Check className="size-4" />}
                  {allWatched ? msg.mark_season_unwatched() : msg.mark_season_watched()}
                </DropdownMenuItem>
              )}
              {manage && s.episodes.some(aired) && (
                <DropdownMenuItem onClick={() => onChoose({ season: s.season })}>
                  <ListIcon className="size-4" /> {msg.choose_release()}
                </DropdownMenuItem>
              )}
              {manage && (have > 0 || inFlight) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => setDeleting(s.season)}>
                    <Trash2 className="size-4" /> {msg.delete_season()}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {seasons.length > 1 ? <TabsContent value={String(s.season)}>{episodes}</TabsContent> : episodes}
      <ConfirmDialog
        open={doomed !== undefined}
        onOpenChange={(o) => !o && setDeleting(undefined)}
        icon={<Trash2 />}
        title={msg.delete_season_q({ n: deleting ?? 0 })}
        // One sentence, of what weighs most; the toast after says the rest.
        description={
          doomed?.episodes.some((e) => e.owned)
            ? msg.delete_season_files({ count: doomed.episodes.filter((e) => e.owned).length })
            : deletion?.cancelled.length
              ? msg.delete_season_cancels({ count: deletion.cancelled.length, list: some(deletion.cancelled, 3) })
              : deletion?.wholeShow
                ? msg.delete_season_whole_show_keeps({ count: deletion.wholeShow })
                : deletion?.skips && msg.delete_season_follow_skips()
        }
        cancel={msg.cancel()}
        confirm={msg.delete()}
        onConfirm={() => deleting !== undefined && void removeSeason(deleting)}
      />
    </Tabs>
  );
};
