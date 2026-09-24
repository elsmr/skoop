import { Check, ChevronDown, Download, Loader2, MoreHorizontal, Play, Star, Trash2 } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { api, type Candidates, type ItemDetail, type WatchView } from "@/api";
import { can } from "@/auth";
import { PlayIcon } from "@/components/Marks";
import { settingsPath } from "@/components/settings/Settings";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { gb, runtime, today } from "@/model";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import type { Scored } from "@skoop/contract/wire";

type Season = ItemDetail["seasons"][number];
type Ep = Season["episodes"][number];

// One way to play a file: ours run in place, servers and the user's app open a link.
export type PlayOption = { id: string; label: string; href?: string; run?: () => void };
export const PlayItem = ({ o }: { o: PlayOption }) =>
  o.href ? (
    <DropdownMenuItem asChild>
      <a href={o.href} target={o.id === "custom" ? undefined : "_blank"} rel="noreferrer">
        <PlayIcon id={o.id} /> {o.label}
      </a>
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem onClick={o.run}>
      <PlayIcon id={o.id} /> {o.label}
    </DropdownMenuItem>
  );

export const releaseKey = (r: Scored["release"]) => r.infoHash?.toLowerCase() ?? r.title;
const aired = (e: Ep) => e.aired !== undefined && e.aired <= today();
const fmt = new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "short", year: "numeric" });
const shortDate = (iso: string) => fmt.format(new Date(`${iso}T00:00:00`));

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

const Candidate = ({ s, onPick, busy }: { s: Scored; onPick: (key: string) => void; busy?: string }) => {
  const key = releaseKey(s.release);
  return (
    <li className={cn("flex items-center gap-3 px-3 py-2", s.rejected && "opacity-60")}>
      <span className="w-8 shrink-0 text-right font-medium tabular-nums">{s.rejected ? "✗" : s.score}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-[11px]">{s.release.title}</div>
        <div className="truncate text-muted-foreground">
          {s.rejected ?? s.reasons.join(" · ")}
          {s.release.sizeBytes ? ` · ${gb(s.release.sizeBytes)}` : ""}
          {s.release.seeders !== undefined ? ` · ${msg.n_seeders({ count: s.release.seeders })}` : ""}
        </div>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="h-7 text-xs"
        disabled={busy !== undefined}
        onClick={() => onPick(key)}
      >
        {busy === key ? <Loader2 className="size-3 animate-spin" /> : msg.use()}
      </Button>
    </li>
  );
};

// What the profile accepts, then what it turned away behind a disclosure;
// either can be picked by hand.
export const CandidateList = ({ c, onPick, busy }: { c: Candidates; onPick: (key: string) => void; busy?: string }) => {
  const ok = c.candidates.filter((s) => !s.rejected).slice(0, 15);
  const out = c.candidates.filter((s) => s.rejected).slice(0, 25);
  if (c.candidates.length === 0) return <NoCandidates c={c} />;
  return (
    <div className="space-y-2 text-xs">
      {ok.length > 0 ? (
        <ul className="divide-y rounded-lg border">
          {ok.map((s) => (
            <Candidate key={releaseKey(s.release)} s={s} onPick={onPick} busy={busy} />
          ))}
        </ul>
      ) : (
        <NoCandidates c={c} />
      )}
      {out.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer select-none items-center gap-1.5 py-1 text-muted-foreground hover:text-foreground">
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
            {msg.n_outside_this_profile({ count: out.length })}
          </summary>
          <ul className="mt-1 divide-y rounded-lg border">
            {out.map((s) => (
              <Candidate key={releaseKey(s.release)} s={s} onPick={onPick} busy={busy} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
};

type Props = {
  imdbId: string;
  seasons: Season[];
  busy?: string;
  // seasons/episode/replace/release as the api takes them
  onAdd: (r: { seasons?: number[]; episode?: number; replace?: boolean; release?: string }, key: string) => void;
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

const Still = ({ e, dim, mark }: { e: Ep; dim: boolean; mark?: WatchView }) => (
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
    {mark && !mark.watched && mark.duration && (
      <span className="absolute inset-x-0 bottom-0 h-0.5 bg-white/30">
        <span className="block h-full bg-primary" style={{ width: `${(100 * mark.position) / mark.duration}%` }} />
      </span>
    )}
  </span>
);

// One episode: still, number, title, then the facts that matter most; the
// visible action is Play or Download, the rest waits behind "…" on hover.
const Row = ({
  imdbId,
  season,
  e,
  busy,
  onAdd,
  onChanged,
  players,
  isNext,
  mark,
  onMark,
}: { imdbId: string; season: number; e: Ep; busy?: string; mark?: WatchView; isNext: boolean } & Pick<
  Props,
  "onAdd" | "onChanged" | "players" | "onMark"
>) => {
  const [cands, setCands] = useState<Candidates | "loading" | undefined>(undefined);
  const key = `${e.key}`;
  const choose = async () => {
    if (cands) return setCands(undefined);
    setCands("loading");
    const r = await api.candidates(imdbId, { season, episode: e.episode });
    if (r.ok) setCands(r.data);
    else {
      setCands(undefined);
      toast.error(r.error.message);
    }
  };
  const remove = async () => {
    const r = await api.deleteEpisode(imdbId, e.key);
    if (r.ok) toast(msg.deleted({ name: e.key }), { description: msg.files_count({ count: r.data.removed.length }) });
    else toast.error(r.error.message);
    onChanged();
  };
  const isAired = aired(e);
  const options = players?.(e.key) ?? [];
  const first = options[0];
  const facts = [runtime(e.runtimeMin), e.aired ? shortDate(e.aired) : msg.tba()].filter(Boolean);
  const state = mark?.watched
    ? msg.state_watched()
    : e.owned
      ? msg.state_in_library()
      : e.active
        ? msg.state_downloading()
        : isAired
          ? msg.state_missing()
          : msg.state_not_aired_yet();
  return (
    <li className={cn("group/ep py-2", !e.owned && "text-muted-foreground")}>
      <div className="flex items-center gap-3">
        {first ? (
          <PlayStill o={first} label={`${first.label} ${e.key}`}>
            <Still e={e} dim={false} mark={mark} />
          </PlayStill>
        ) : (
          <Still e={e} dim={!e.owned} mark={mark} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 text-sm">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              E{String(e.episode).padStart(2, "0")}
            </span>
            <span className={cn("min-w-0 truncate", e.owned ? "font-medium text-foreground" : "")}>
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
        {e.active ? (
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-primary">
            <Loader2 aria-hidden className="size-3.5 animate-spin" /> {msg.state_downloading()}
          </span>
        ) : !e.owned && isAired ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 text-xs"
            disabled={busy !== undefined}
            aria-label={msg.download_key({ key: e.key })}
            onClick={() => onAdd({ seasons: [season], episode: e.episode }, key)}
          >
            {busy === key ? <Loader2 className="size-3 animate-spin" /> : <Download className="size-3.5" />}
            {msg.download()}
          </Button>
        ) : null}
        {(e.owned || isAired) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 shrink-0 opacity-0 transition-opacity group-hover/ep:opacity-100 group-focus-within/ep:opacity-100 data-[state=open]:opacity-100"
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
              <DropdownMenuItem onClick={() => void choose()}>
                {e.owned ? msg.replace_with_another_release() : msg.choose_release_yourself()}
              </DropdownMenuItem>
              {e.owned && (
                <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
                  <Trash2 className="size-4" /> {msg.delete_episode()}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <AnimatePresence initial={false}>
        {cands && (
          <m.div
            key="c"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
            className="mt-2 overflow-hidden pl-[6.75rem]"
          >
            {cands === "loading" ? (
              <div className="shimmer h-16 rounded-lg" />
            ) : (
              <CandidateList
                c={cands}
                busy={busy}
                onPick={(rk) => {
                  setCands(undefined);
                  onAdd({ seasons: [season], episode: e.episode, replace: true, release: rk }, key);
                }}
              />
            )}
          </m.div>
        )}
      </AnimatePresence>
    </li>
  );
};

// The still doubles as the play control for the preferred player.
const PlayStill = ({ o, label, children }: { o: PlayOption; label: string; children: React.ReactNode }) => {
  const cls = "relative shrink-0 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring";
  const overlay = (
    <span
      aria-hidden
      className="absolute inset-0 grid place-items-center rounded-md border border-white/10 bg-black/40 opacity-0 glass-sm transition-opacity group-hover/ep:opacity-100 group-focus-within/ep:opacity-100"
    >
      <Play className="size-5 fill-white text-white" />
    </span>
  );
  return o.href ? (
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
};

// One section per season: a Download for what is missing in the heading, the
// episodes underneath. Seasons with nothing on disk start collapsed, and so
// do fully watched ones while something else is left to watch.
export const Seasons = ({
  imdbId,
  seasons,
  busy,
  onAdd,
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
  const toggle = (n: number) =>
    setClosed((c) => (c.has(n) ? new Set([...c].filter((x) => x !== n)) : new Set([...c, n])));
  return (
    <div className="space-y-6">
      {seasons.map((s) => {
        const have = s.episodes.filter((e) => e.owned).length;
        const missing = s.episodes.filter((e) => !e.owned && !e.active && aired(e)).length;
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
                <h3 className="font-medium">{msg.season_n({ n: s.season })}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {have}/{s.episodes.length}
                  {missing ? ` · ${msg.n_missing({ count: missing })}` : ""}
                </span>
              </button>
              {missing > 1 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  disabled={busy !== undefined}
                  aria-label={msg.download_missing_from_season({ count: missing, n: s.season })}
                  onClick={() => onAdd({ seasons: [s.season] }, `s${s.season}`)}
                >
                  {busy === `s${s.season}` ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <Download className="size-3.5" />
                  )}
                  {msg.download_n({ count: missing })}
                </Button>
              )}
              {have > 0 && onMarkSeason && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 shrink-0"
                      aria-label={msg.more_for_season({ n: s.season })}
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onMarkSeason(s.season, !allWatched)}>
                      {allWatched ? msg.mark_season_unwatched() : msg.mark_season_watched()}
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
    </div>
  );
};
