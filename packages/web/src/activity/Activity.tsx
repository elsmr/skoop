import { ArrowDown, ArrowUp, Check, Loader2, MoreHorizontal, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Eyebrow } from "@/shared/ui/eyebrow";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Progress } from "@/shared/ui/progress";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/shared/ui/sheet";
import { cn } from "@/shared/utils";
import {
  clearActivity,
  dismiss,
  dismissRuns,
  hidden,
  isFailure,
  markFailuresSeen,
  newestFailure,
  seenFailures,
  unseenFailures,
  useHidden,
} from "@/activity/dismissed";
import { ago, eta, gb, left, list, mbs, percent } from "@/shared/format";
import { counts, isActive, type Title } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import type { DownloadRow, ItemDetail, RunView, Snapshot } from "@skoop/contract";
import { useLive } from "@/api/status";
import { downloads } from "@/api/downloads";
import { items } from "@/api/items";
import { BEST, ReleasePicker, releaseKey } from "@/title/ReleasePicker";

const label = (j: DownloadRow) => `${j.item?.title ?? j.imdbId}${j.episodeKey ? ` ${j.episodeKey}` : ""}`;

export const abandon = async (j: DownloadRow, keepFiles: boolean) => {
  await downloads.abandon(j.id, keepFiles).match(
    () =>
      toast(msg.removed({ name: label(j) }), {
        description: keepFiles ? msg.files_kept() : msg.torrent_and_data_deleted(),
      }),
    (f) => toast.error(msg.could_not_remove_download({ id: j.id }), { description: f.message }),
  );
};

const pause = async (j: DownloadRow, paused: boolean) => {
  await downloads.pause(j.id, paused).match(
    () => toast(paused ? msg.paused_name({ name: label(j) }) : msg.resumed_name({ name: label(j) })),
    (f) =>
      toast.error(paused ? msg.could_not_pause({ name: label(j) }) : msg.could_not_resume({ name: label(j) }), {
        description: f.message,
      }),
  );
};

// Another release for a download in flight: one from the list, or the daemon's pick.
const Swap = ({ j, detail, onClose }: { j: DownloadRow; detail: ItemDetail; onClose: () => void }) => {
  const [busy, setBusy] = useState<string>();
  const key = j.episodeKey?.match(/^S(\d+)(?:E(\d+))?$/);
  const swap = async (release?: string, force?: boolean) => {
    setBusy(release ?? BEST);
    await downloads.swap(j.id, { release, force }).match(
      (next) => {
        toast(msg.swapped_name({ name: label(j) }), { description: next.release.title });
        onClose();
      },
      (f) => toast.error(msg.could_not_swap({ name: label(j) }), { description: f.message }),
    );
    setBusy(undefined);
  };
  return (
    <ReleasePicker
      detail={detail}
      want={{
        imdbId: j.imdbId,
        season: key?.[1] ? Number(key[1]) : undefined,
        episode: key?.[2] ? Number(key[2]) : undefined,
      }}
      current={releaseKey(j.release)}
      busy={busy}
      onPick={(p) => void swap(p.release, p.force)}
      onBest={() => void swap()}
      onClose={onClose}
    />
  );
};

// While a torrent moves, its arrow fills in the direction of the traffic.
const StateIcon = ({ j }: { j: DownloadRow }) => (
  <span role="img" aria-label={STATE[j.state]()}>
    {j.state === "downloading" ? (
      <span className="relative grid size-3.5 place-items-center text-primary">
        <ArrowDown className="size-3.5 opacity-30" />
        <ArrowDown className="absolute size-3.5 animate-fill-down" />
      </span>
    ) : j.state === "imported" ? (
      <span className="relative grid size-3.5 place-items-center text-primary">
        <ArrowUp className="size-3.5 opacity-30" />
        <ArrowUp className="absolute size-3.5 animate-fill-up" />
      </span>
    ) : j.state === "done" ? (
      <Check className="size-3.5 text-success" />
    ) : (
      <X className={cn("size-3.5", isFailure(j) ? "text-destructive" : "text-muted-foreground")} />
    )}
  </span>
);

// What the release name promises, in the order people read it.
const quality = (j: DownloadRow) =>
  [
    j.quality.resolution,
    j.quality.source && SOURCE[j.quality.source],
    j.quality.codec,
    j.quality.hdr !== "sdr" ? j.quality.hdr.toUpperCase().replace("+", " + ") : "",
    gb(j.torrent?.sizeBytes ?? j.release.sizeBytes),
  ].filter(Boolean);
const STATE: Record<DownloadRow["state"], () => string> = {
  downloading: msg.state_downloading,
  imported: msg.state_seeding,
  done: msg.state_done,
  failed: msg.state_failed,
};
const SOURCE: Record<NonNullable<DownloadRow["quality"]["source"]>, string> = {
  remux: "Remux",
  bluray: "Blu-ray",
  web: "WEB",
  hdtv: "HDTV",
  dvd: "DVD",
  cam: "CAM",
};
const nothingReceived = (j: DownloadRow) =>
  msg.nothing_received_for({
    time: left(Math.max(0, (Date.now() - Date.parse(j.progressAt ?? j.createdAt)) / 1000)),
  });
const subline = (j: DownloadRow) => {
  if (j.state === "downloading")
    return j.torrent
      ? [
          j.torrent.queued
            ? msg.fetching_metadata()
            : j.torrent.paused
              ? msg.paused()
              : mbs(j.torrent.rateDown) || (j.torrent.progress === 0 ? nothingReceived(j) : "—"),
          eta(j) ? msg.time_left({ time: eta(j) }) : "",
          ...quality(j),
        ]
          .filter(Boolean)
          .join(" · ")
      : msg.not_in_client();
  return [j.state === "failed" && j.reason ? j.reason : "", ...quality(j)].filter(Boolean).join(" · ");
};

// Seeding counts the torrent's ratio toward the configured target.
const Row = ({
  j,
  seedRatio,
  onOpen,
  onDismiss,
  onSwap,
}: {
  j: DownloadRow;
  seedRatio?: number;
  onOpen: (j: DownloadRow) => void;
  onDismiss?: (j: DownloadRow) => void;
  onSwap?: (j: DownloadRow) => void;
}) => (
  <m.li
    layout
    initial={{ opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0 }}
    transition={{ type: "spring", stiffness: 400, damping: 34 }}
    className="flex items-start gap-3 py-2.5"
  >
    <span className="mt-1 grid size-5 shrink-0 place-items-center">
      <StateIcon j={j} />
    </span>
    <button
      type="button"
      onClick={() => onOpen(j)}
      className="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm">
          {label(j)}
          {j.state === "downloading" && <span className="text-muted-foreground"> · {j.client}</span>}
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {j.state === "downloading"
            ? j.torrent && percent(j.torrent.progress)
            : j.state === "imported"
              ? msg.seeding()
              : ago(j.updatedAt)}
        </span>
      </div>
      {j.state === "downloading" && <Progress value={(j.torrent?.progress ?? 0) * 100} className="mt-1.5 h-1" />}
      {j.state === "imported" && j.torrent && seedRatio && (
        <Progress
          aria-label={msg.ratio_of({ ratio: j.torrent.ratio.toFixed(2), target: seedRatio })}
          value={Math.min(100, (j.torrent.ratio / seedRatio) * 100)}
          className="mt-1.5 h-1"
        />
      )}
      <div className={cn("mt-0.5 truncate text-xs text-muted-foreground", isFailure(j) && "text-destructive/80")}>
        {subline(j)}
      </div>
    </button>
    {onDismiss && (
      <Button
        variant="ghost"
        size="icon-xs"
        className="shrink-0 text-muted-foreground"
        aria-label={msg.dismiss_name({ name: label(j) })}
        onClick={() => onDismiss(j)}
      >
        <X aria-hidden className="size-3.5" />
      </Button>
    )}
    {isActive(j) && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" className="shrink-0" aria-label={msg.actions_for({ name: label(j) })}>
            <MoreHorizontal aria-hidden className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {j.state === "downloading" ? (
            <>
              {j.torrent && !j.torrent.queued && (
                <DropdownMenuItem onClick={() => void pause(j, !j.torrent?.paused)}>
                  {j.torrent.paused ? msg.resume() : msg.pause()}
                </DropdownMenuItem>
              )}
              {onSwap && <DropdownMenuItem onClick={() => onSwap(j)}>{msg.swap_release()}</DropdownMenuItem>}
              <DropdownMenuItem variant="destructive" onClick={() => void abandon(j, false)}>
                {msg.cancel_download()}
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuItem onClick={() => void abandon(j, true)}>{msg.stop_seeding()}</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => void abandon(j, false)}>
                {msg.delete_download()}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    )}
  </m.li>
);

// Runs and downloads share the list, so a run's subline says it is one.
const WHAT: Record<RunView["kind"], { active: () => string; done: () => string }> = {
  import: { active: msg.processing_after_download, done: msg.processed_after_download },
  manual: { active: msg.processing, done: msg.processed },
  reindex: { active: msg.processing_for_playback, done: msg.processed_for_playback },
};
const what = (r: RunView) => WHAT[r.kind][r.pending > 0 ? "active" : "done"]();
const ENRICHER: Record<string, () => string> = {
  keyframes: msg.indexing,
  trickplay: msg.preview_thumbnails,
  subtitles: msg.subtitles,
  subtitle_timing: msg.subtitle_timing,
  skips: msg.skip_intro_credits,
};
const enricherName = (e: string) => ENRICHER[e]?.() ?? e;

// One enrichment request: how far along, how long to go, what it is on
// right now. Failures are worth a line each; the queue is a number.
const RunRow = ({ r, onDismiss }: { r: RunView; onDismiss?: (r: RunView) => void }) => {
  const [showFailed, setShowFailed] = useState(false);
  const active = r.pending > 0;
  const settled = r.done + r.failed;
  const tail = r.failed ? msg.n_failed({ count: r.failed }) : "";
  return (
    <m.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ type: "spring", stiffness: 400, damping: 34 }}
      className="flex items-start gap-3 py-2.5"
    >
      <span
        role="img"
        aria-label={active ? msg.run_running() : r.failed ? msg.run_finished_with_failures() : msg.run_finished()}
        className="mt-1 grid size-5 shrink-0 place-items-center"
      >
        {active ? (
          <Loader2 className="size-3.5 animate-spin text-primary" />
        ) : r.failed ? (
          <X className="size-3.5 text-destructive" />
        ) : (
          <Check className="size-3.5 text-success" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm">{r.label}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {active
              ? [percent(settled / r.total), r.etaMs !== undefined ? msg.time_left({ time: left(r.etaMs / 1000) }) : ""]
                  .filter(Boolean)
                  .join(" · ")
              : ago(r.updatedAt)}
          </span>
        </div>
        {active && <Progress value={(settled / r.total) * 100} className="mt-1.5 h-1" />}
        <div className={cn("mt-0.5 truncate text-xs text-muted-foreground")}>
          {[what(r), tail].filter(Boolean).join(" · ")}
        </div>
        {r.running.map((x) => (
          <div key={`${x.enricher}/${x.name}`} className="truncate text-xs text-muted-foreground">
            {enricherName(x.enricher)} · {x.name}
            {x.ratio !== undefined ? ` · ${percent(x.ratio)}` : ""}
          </div>
        ))}
        {r.failures.length > 0 && (
          <button
            type="button"
            className="mt-0.5 text-xs text-destructive/80 hover:underline"
            onClick={() => setShowFailed((v) => !v)}
          >
            {showFailed ? msg.hide_failures() : msg.show_n_failed({ count: r.failures.length })}
          </button>
        )}
        {showFailed &&
          r.failures.map((f) => (
            <div key={`${f.enricher}/${f.name}`} className="truncate text-xs text-destructive/80">
              {enricherName(f.enricher)} · {f.name}
              {f.error ? ` · ${f.error}` : ""}
            </div>
          ))}
      </div>
      {onDismiss && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0 text-muted-foreground"
          aria-label={msg.dismiss_name({ name: r.label })}
          onClick={() => onDismiss(r)}
        >
          <X aria-hidden className="size-3.5" />
        </Button>
      )}
    </m.li>
  );
};

type SheetProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  snap?: Snapshot;
  onOpen: (j: DownloadRow) => void;
};

// Everything the daemon has done or is doing, newest first: the web `status`.
export const ActivitySheet = ({ open, onOpenChange, snap, onOpen }: SheetProps) => {
  const [all, setAll] = useState(false);
  const h = useHidden();
  const jobs = snap?.downloads ?? [];
  const runs = snap?.runs ?? [];
  const active = jobs.filter(isActive).toSorted((a, b) => b.id - a.id);
  const processing = runs.filter((r) => r.pending > 0);
  // Downloads and enrichment runs that are over, interleaved by when.
  const recent = [
    ...jobs.filter((j) => !isActive(j) && !hidden(j, h.downloads, h)).map((j) => ({ at: j.updatedAt, download: j })),
    ...runs.filter((r) => r.pending === 0 && !hidden(r, h.runs, h)).map((r) => ({ at: r.updatedAt, run: r })),
  ].toSorted((a, b) => b.at.localeCompare(a.at));
  const shown = all ? recent : recent.slice(0, 15);
  const clear = () => recent[0] && clearActivity(recent[0].at);
  const [swapping, setSwapping] = useState<{ j: DownloadRow; detail: ItemDetail }>();
  const openSwap = (j: DownloadRow) =>
    void items.get(j.imdbId).match(
      (detail) => setSwapping({ j, detail }),
      (f) => toast.error(msg.could_not_load_name({ name: label(j) }), { description: f.message }),
    );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" aria-describedby={undefined} className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{msg.activity()}</SheetTitle>
        </SheetHeader>
        <div className="space-y-6 px-4 pb-6">
          <section>
            <Eyebrow className="mb-1">{msg.active()}</Eyebrow>
            {active.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">{msg.nothing_in_flight()}</p>
            ) : (
              <ul className="divide-y">
                <AnimatePresence initial={false}>
                  {active.map((j) => (
                    <Row key={j.id} j={j} seedRatio={snap?.seedRatio} onOpen={onOpen} onSwap={openSwap} />
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </section>
          {processing.length > 0 && (
            <section>
              <Eyebrow className="mb-1">{msg.processing()}</Eyebrow>
              <ul className="divide-y">
                <AnimatePresence initial={false}>
                  {processing.map((r) => (
                    <RunRow key={r.id} r={r} />
                  ))}
                </AnimatePresence>
              </ul>
            </section>
          )}
          <section>
            <div className="mb-1 flex items-center justify-between">
              <Eyebrow>{msg.recent()}</Eyebrow>
              {recent.length > 0 && (
                <Button variant="ghost" size="sm" className="h-6 px-2 text-xs text-muted-foreground" onClick={clear}>
                  {msg.clear()}
                </Button>
              )}
            </div>
            {recent.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">{msg.nothing_recent()}</p>
            ) : (
              <>
                <ul className="divide-y">
                  <AnimatePresence initial={false}>
                    {shown.map((x) =>
                      "download" in x ? (
                        <Row
                          key={`download-${x.download.id}`}
                          j={x.download}
                          onOpen={onOpen}
                          onDismiss={(j) => dismiss([j.id])}
                        />
                      ) : (
                        <RunRow key={`run-${x.run.id}`} r={x.run} onDismiss={(r) => dismissRuns([r.id])} />
                      ),
                    )}
                  </AnimatePresence>
                </ul>
                {recent.length > shown.length && (
                  <Button variant="ghost" size="xs" className="mt-2 text-muted-foreground" onClick={() => setAll(true)}>
                    {msg.show_all_n({ count: recent.length })}
                  </Button>
                )}
              </>
            )}
          </section>
        </div>
        {swapping && <Swap {...swapping} onClose={() => setSwapping(undefined)} />}
      </SheetContent>
    </Sheet>
  );
};

// The header's Activity button: failures first, else what is actually
// running; a queued backfill is not a number to shout. Failures count as seen
// once Activity is opened, not on every snapshot while it is open.
export const useActivityBadge = (open: boolean, titles: Title[]) => {
  const snap = useLive((s) => s.snapshot);
  const h = useHidden();
  const [seen, setSeen] = useState(seenFailures);
  const jobs = snap?.downloads ?? [];
  const newest = newestFailure(jobs);
  if (open && newest > seen) setSeen(newest);
  useEffect(() => {
    if (open) markFailuresSeen(snap?.downloads ?? []);
  }, [open, snap?.downloads]);
  const n = counts(titles);
  const unseen = unseenFailures(jobs, seen, h).length;
  const downloading = jobs.filter((j) => j.state === "downloading").length;
  const processing = (snap?.runs ?? []).filter((r) => r.pending > 0).length;
  return {
    label: list(
      [
        downloading ? msg.n_downloading({ count: downloading }) : "",
        processing ? msg.n_processing({ count: processing }) : "",
        n.seeding ? msg.n_seeding({ count: n.seeding }) : "",
        unseen ? msg.n_failed({ count: unseen }) : "",
        n.indexingFailed ? msg.n_indexing_failed({ count: n.indexingFailed }) : "",
      ].filter(Boolean),
    ),
    alerts: unseen + n.indexingFailed,
    running: downloading + processing,
    seeding: n.seeding,
  };
};
export type ActivityBadge = ReturnType<typeof useActivityBadge>;
