import { Check, Download, MoreHorizontal, Play, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Eyebrow } from "@/shared/ui/eyebrow";
import { date, runtime, size } from "@/shared/format";
import { language } from "@/shared/languages";
import { m as msg } from "@/paraglide/messages";
import { uniq } from "@/player/labels";
import type { EpisodeView, WatchView, MediaFile } from "@skoop/contract";
import { cn } from "@/shared/utils";
import { ArrivalLine, arrivedShare, arrivingPlays } from "./Arrival";
import { Facts } from "./Facts";
import { PlayButton, type PlayOption } from "./play";
import { AudioPick, type Picks, SubPick } from "./Tracks";
import { mediaUrl } from "@/api/streams";

// The episode to watch next, with everything needed to watch it: still,
// synopsis, the play controls, and what the file on disk is like.
export const NextUp = ({
  imdbId,
  ep,
  file,
  play,
  mark,
  languages,
  picks,
  onPick,
  onRestart,
  onMark,
  onDelete,
}: {
  imdbId: string;
  ep: EpisodeView;
  file: MediaFile;
  play: PlayOption[];
  mark?: WatchView;
  languages: string[];
  picks: { audio: number; sub: string | undefined };
  onPick: (p: Picks) => void;
  onRestart: () => void;
  onMark?: (watched: boolean) => void;
  onDelete: () => void;
}) => {
  const partway = mark && !mark.watched && mark.position > 0 ? mark : undefined;
  const first = play[0];
  const subs = uniq(file.subtitles.map((s) => language(s.lang) ?? s.title));
  // Still downloading, yet offered: it plays now, and says how much is here.
  const arriving = file.downloading ? arrivedShare(file, ep.progress) : undefined;
  const still = (
    <span className="relative block aspect-video w-full overflow-hidden rounded-lg bg-muted sm:w-64">
      {ep.still ? (
        <img src={ep.still} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="absolute inset-0 grid place-items-center font-mono text-sm text-muted-foreground">
          {ep.key}
        </span>
      )}
      {arriving !== undefined && <ArrivalLine share={arriving} ready className="h-1" />}
      {partway?.duration && (
        <span className={cn("absolute inset-x-0 bottom-0 h-1", arriving === undefined && "bg-white/30")}>
          <span
            className="block h-full bg-primary"
            style={{ width: `${(100 * partway.position) / partway.duration}%` }}
          />
        </span>
      )}
    </span>
  );
  return (
    <section aria-label={msg.next_up()} className="rounded-xl border bg-card/40 p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:gap-5">
        {first?.run ? (
          <button
            type="button"
            onClick={first.run}
            aria-label={`${first.label} ${ep.key}`}
            className="group/still relative shrink-0 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {still}
            <span
              aria-hidden
              className="absolute inset-0 grid place-items-center rounded-lg bg-black/40 opacity-0 glass-sm transition-opacity group-hover/still:opacity-100"
            >
              <Play className="size-8 fill-white text-white" />
            </span>
          </button>
        ) : (
          still
        )}
        <div className="min-w-0 flex-1">
          <Eyebrow asChild>
            <div>{msg.next_up()}</div>
          </Eyebrow>
          <h2 className="mt-1 text-lg leading-tight font-semibold">
            <span className="font-mono text-sm font-normal text-muted-foreground">{ep.key}</span>{" "}
            {ep.title ?? msg.untitled()}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {ep.aired && <span>{date(ep.aired)}</span>}
            {ep.runtimeMin && <span>{runtime(ep.runtimeMin)}</span>}
            {ep.rating !== undefined && <span>★ {ep.rating.toFixed(1)}</span>}
            {arriving !== undefined && <span>{arrivingPlays(arriving)}</span>}
          </div>
          {ep.overview && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-foreground/85">{ep.overview}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <PlayButton play={play} partway={partway} />
            {partway && first?.id === "builtin" && (
              <Button size="sm" variant="ghost" onClick={onRestart}>
                <RotateCcw className="size-4" /> {msg.from_the_beginning()}
              </Button>
            )}
            {onMark && (
              <Button size="sm" variant="ghost" onClick={() => onMark(!mark?.watched)}>
                <Check className="size-4" /> {mark?.watched ? msg.mark_unwatched() : msg.mark_watched()}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={msg.more_for({ key: ep.key })}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-56">
                <DropdownMenuItem asChild>
                  <a href={mediaUrl.file(imdbId, file.key, { download: true })}>
                    <Download className="size-4" /> {msg.download_file()}
                    <span className="ml-auto tabular-nums text-muted-foreground">{size(file.size)}</span>
                  </a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={onDelete}>
                  <Trash2 className="size-4" /> {msg.delete_episode()}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Facts f={file} subs={subs} />
          <dl className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {file.audio.length > 0 && (
              <div className="flex min-w-0 items-center gap-1.5">
                <dt>{msg.audio()}</dt>
                <dd className="min-w-0 text-foreground">
                  <AudioPick file={file} audio={picks.audio} onPick={(audio) => onPick({ audio })} />
                </dd>
              </div>
            )}
            {file.subtitles.length > 0 && (
              <div className="flex min-w-0 items-center gap-1.5">
                <dt>{msg.subtitles()}</dt>
                <dd className="min-w-0 text-foreground">
                  <SubPick
                    file={file}
                    languages={languages}
                    sub={picks.sub}
                    onPick={(sub) => onPick({ sub: sub ?? null })}
                  />
                </dd>
              </div>
            )}
            <div>{uniq([file.container.toUpperCase(), size(file.size) || undefined]).join(" ")}</div>
          </dl>
        </div>
      </div>
    </section>
  );
};
