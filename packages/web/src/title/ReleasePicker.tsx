import { ChevronDown, List as ListIcon, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { can } from "@/auth/session";
import { settingsPath } from "@/settings/Settings";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { List } from "@/shared/ui/list";
import { Select } from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { cn } from "@/shared/utils";
import { size } from "@/shared/format";
import { today } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import type { Scored, Candidates, ImdbId, ItemDetail } from "@skoop/contract";
import { items } from "@/api/items";
import { s00 } from "./AutoDialog";

export const releaseKey = (r: Scored["release"]) => r.infoHash?.toLowerCase() ?? r.title;
// `busy` while the daemon picks the release itself.
export const BEST = "best";
// `busy` prefix while a release is started to play now.
export const PLAY = "play:";

// Nothing to offer: say which of the three reasons, and where to fix it.
const NoCandidates = ({ c }: { c: Candidates }) => {
  const failed = c.outcomes.filter((o) => o.error);
  const noIndexers = c.outcomes.length === 0;
  const fix = can("settings:write") ? (
    <Link href={settingsPath("indexers")} className="underline underline-offset-2">
      {msg.settings_indexers()}
    </Link>
  ) : (
    msg.ask_owner_for_indexer()
  );
  return (
    <div role="status" className="space-y-1.5 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
      <div className="text-foreground">{c.reason ?? msg.nothing_found()}</div>
      {noIndexers && (
        <div>
          {msg.nowhere_to_search()} {fix}.
        </div>
      )}
      {!noIndexers && failed.length > 0 && (
        <ul className="space-y-0.5">
          {failed.map((o) => (
            <li key={o.indexer} className="truncate">
              <span className="font-medium text-foreground">{o.indexer}</span>: {o.error}
            </li>
          ))}
        </ul>
      )}
      {!noIndexers && failed.length === c.outcomes.length && (
        <div>
          {msg.check_them_in()} {fix}.
        </div>
      )}
      {!noIndexers && failed.length < c.outcomes.length && (
        <div>{msg.searched_n_indexers({ count: c.outcomes.length - failed.length })}</div>
      )}
    </div>
  );
};

// `force` once the user has said to download a release that won't fit.
type ListProps = {
  onPick: (key: string, force: boolean) => void;
  onPlay?: (key: string) => void;
  busy?: string;
  current?: string;
};

// Nothing and less shown as zero.
const space = (bytes: number) => size(Math.max(bytes, 0));
// The daemon's rule (Candidates in the contract), so a pick it would refuse asks first.
const fitsOn = (c: Candidates, s: Scored) => c.free === undefined || c.free - (s.release.sizeBytes ?? 0) >= c.keep;

const Candidate = ({ s, c, onPick, onPlay, busy, current }: { s: Scored; c: Candidates } & ListProps) => {
  const key = releaseKey(s.release);
  const fits = fitsOn(c, s);
  const [asking, setAsking] = useState(false);
  return (
    <li className={cn("flex items-center gap-3 px-3 py-2", s.rejected && "opacity-60")}>
      <span className="w-8 shrink-0 text-right font-medium tabular-nums">{s.rejected ? "✗" : s.score}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-[11px]">{s.release.title}</div>
        {asking ? (
          <div role="alert" className="text-destructive">
            {msg.needs_download_anyway({
              need: space(s.release.sizeBytes ?? 0),
              free: space(c.free ?? 0),
              keep: space(c.keep),
            })}
          </div>
        ) : (
          <div className="truncate text-muted-foreground">
            {[
              s.release.sizeBytes ? size(s.release.sizeBytes) : undefined,
              s.release.seeders === undefined ? undefined : msg.n_seeders({ count: s.release.seeders }),
              s.rejected ?? s.reasons.join(" · "),
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
      </div>
      {key === current ? (
        <Badge variant="tag">{msg.current_release()}</Badge>
      ) : (
        <>
          {!fits && !asking && (
            <Badge variant="tag" className="text-destructive">
              {msg.wont_fit()}
            </Badge>
          )}
          {onPlay && fits && (
            <Button
              size="icon-xs"
              variant="outline"
              aria-label={msg.play_now()}
              disabled={busy !== undefined}
              loading={busy === PLAY + key}
              icon={<Play />}
              onClick={() => onPlay(key)}
            />
          )}
          <Button
            size="xs"
            variant={asking ? "destructive" : "outline"}
            disabled={busy !== undefined}
            loading={busy === key}
            onClick={() => (fits || asking ? onPick(key, asking) : setAsking(true))}
          >
            {asking ? msg.download_anyway() : msg.use()}
          </Button>
        </>
      )}
    </li>
  );
};

// What the profile accepts, then what it turned away behind a disclosure;
// either can be picked by hand.
const CandidateList = ({ c, ...rest }: { c: Candidates } & ListProps) => {
  const ok = c.candidates.filter((s) => !s.rejected).slice(0, 15);
  const out = c.candidates.filter((s) => s.rejected).slice(0, 25);
  if (c.candidates.length === 0) return <NoCandidates c={c} />;
  return (
    <div className="space-y-2 text-xs">
      {ok.length > 0 ? (
        <List>
          {ok.map((s) => (
            <Candidate key={releaseKey(s.release)} s={s} c={c} {...rest} />
          ))}
        </List>
      ) : (
        <NoCandidates c={c} />
      )}
      {out.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer select-none items-center gap-1.5 py-1 text-muted-foreground hover:text-foreground">
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
            {msg.n_outside_this_profile({ count: out.length })}
          </summary>
          <List className="mt-1">
            {out.map((s) => (
              <Candidate key={releaseKey(s.release)} s={s} c={c} {...rest} />
            ))}
          </List>
        </details>
      )}
    </div>
  );
};

export type Want = { imdbId: ImdbId; season?: number; episode?: number };
export type Pick = { release: string; quality: string; season?: number; episode?: number; force: boolean };

// The season a series-wide want is narrowed to: one release cannot cover
// several seasons' wants, so the first with something missing.
const firstMissing = (seasons: ItemDetail["seasons"]) =>
  (
    seasons.find((s) => s.episodes.some((e) => !e.owned && !e.active && e.aired !== undefined && e.aired <= today())) ??
    seasons[0]
  )?.season;

// The releases the indexers offer for one want, judged against a profile
// the dialog can switch, best first. `current` marks the release already in
// use, which cannot be picked again; `onBest` leaves the pick to the daemon.
// Mounted only while open.
export const ReleasePicker = ({
  detail,
  want,
  profile,
  current,
  busy,
  onPick,
  onPlay,
  onBest,
  onClose,
}: {
  detail: ItemDetail;
  want: Want;
  // The profile to start from; the title's default when unset.
  profile?: string;
  current?: string;
  busy?: string;
  onPick: (p: Pick) => void;
  // Starts a release to play while it downloads, instead of picking it.
  onPlay?: (p: Pick) => void;
  onBest?: () => void;
  onClose: () => void;
}) => {
  const [quality, setQuality] = useState(profile ?? detail.profiles.default);
  const pickSeason = detail.item.kind === "series" && want.season === undefined;
  const [season, setSeason] = useState(pickSeason ? firstMissing(detail.seasons) : want.season);
  const key = `${season} ${quality}`;
  const [answer, setAnswer] = useState<{ key: string; data?: Candidates; error?: string }>();
  useEffect(() => {
    let stale = false;
    void items.candidates(want.imdbId, { season, episode: want.episode, quality }).match(
      (data) => !stale && setAnswer({ key, data }),
      (f) => !stale && setAnswer({ key, error: f.message }),
    );
    return () => {
      stale = true;
    };
  }, [want.imdbId, want.episode, season, quality, key]);
  const shown = answer?.key === key ? answer : undefined;
  const what =
    want.season === undefined
      ? undefined
      : `${s00(want.season)}${want.episode ? `E${String(want.episode).padStart(2, "0")}` : ""}`;
  const acceptable = shown?.data?.candidates.filter((c) => !c.rejected).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className={cn(
          "max-h-[85dvh] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 p-4 sm:max-w-[min(42rem,calc(100%-2rem))] sm:p-6",
          // A bottom sheet on phones: thumbs reach it, and the list gets the width.
          "max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:border-x-0 max-sm:border-b-0 max-sm:data-[state=open]:slide-in-from-bottom-1/2",
        )}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{msg.choose_release()}</DialogTitle>
          <DialogDescription className="truncate">
            {detail.item.title}
            {detail.item.year && ` (${detail.item.year})`}
            {what && ` · ${what}`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {pickSeason && (
            <Select
              size="sm"
              className="w-auto"
              aria-label={msg.season()}
              value={season}
              onChange={(e) => setSeason(Number(e.target.value))}
            >
              {detail.seasons.map((s) => (
                <option key={s.season} value={s.season}>
                  {msg.season_n({ n: s.season })}
                </option>
              ))}
            </Select>
          )}
          <Select
            size="sm"
            className="w-auto"
            aria-label={msg.quality_profile()}
            value={quality}
            onChange={(e) => setQuality(e.target.value)}
          >
            {detail.profiles.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
          {acceptable !== undefined && shown?.data?.candidates.length ? (
            <span>{msg.k_of_n_acceptable({ k: acceptable, n: shown.data.candidates.length })}</span>
          ) : null}
          {shown?.data?.free !== undefined && (
            <span>{msg.disk_free({ free: space(shown.data.free), keep: space(shown.data.keep) })}</span>
          )}
          {onBest && (
            <Button
              size="sm"
              className="ml-auto"
              disabled={busy !== undefined}
              loading={busy === BEST}
              onClick={onBest}
            >
              {msg.best_other_release()}
            </Button>
          )}
        </div>
        <div className="-mx-1 min-h-0 overflow-y-auto px-1">
          {shown?.data ? (
            <CandidateList
              c={shown.data}
              busy={busy}
              current={current}
              onPick={(release, force) => onPick({ release, quality, season, episode: want.episode, force })}
              onPlay={
                onPlay && ((release) => onPlay({ release, quality, season, episode: want.episode, force: false }))
              }
            />
          ) : shown?.error ? (
            <p role="alert" className="text-sm text-destructive">
              {shown.error}
            </p>
          ) : (
            <Skeleton className="h-24" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

// The way into the picker where a row has no room for words.
export const ChooseReleaseIcon = ({
  label,
  loading,
  onClick,
}: {
  label: string;
  loading?: boolean;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        size="icon-xs"
        variant="ghost"
        className="relative shrink-0"
        aria-label={label}
        loading={loading}
        icon={<ListIcon />}
        onClick={onClick}
      />
    </TooltipTrigger>
    <TooltipContent>{msg.choose_release()}</TooltipContent>
  </Tooltip>
);
