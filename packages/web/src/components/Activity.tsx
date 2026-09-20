import { ArrowDown, ArrowUp, Check, Loader2, MoreHorizontal, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useState } from "react";
import { toast } from "sonner";
import { api, type Snapshot } from "@/api";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { ago, clearActivity, dismiss, dismissRuns, eta, gb, hidden, isActive, left, mbs, useHidden } from "@/model";
import type { JobRow, RunView } from "@skoop/api";

const label = (j: JobRow) => `${j.item?.title ?? j.imdbId}${j.episodeKey ? ` ${j.episodeKey}` : ""}`;

export const abandon = async (j: JobRow, keepFiles: boolean) => {
  const r = await api.abandon(j.id, keepFiles);
  if (r.ok) toast(`Removed ${label(j)}`, { description: keepFiles ? "files kept" : "torrent and data deleted" });
  else toast.error(`Could not remove job ${j.id}`, { description: r.error.message });
};

const pause = async (j: JobRow, paused: boolean) => {
  const r = await api.pause(j.id, paused);
  if (r.ok) toast(`${paused ? "Paused" : "Resumed"} ${label(j)}`);
  else toast.error(`Could not ${paused ? "pause" : "resume"} ${label(j)}`, { description: r.error.message });
};

// While a torrent moves, its arrow fills in the direction of the traffic.
const StateIcon = ({ j }: { j: JobRow }) => (
  <span role="img" aria-label={j.state === "imported" ? "seeding" : j.state}>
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
      <X className="size-3.5 text-destructive" />
    )}
  </span>
);

// What the release name promises, in the order people read it.
const quality = (j: JobRow) =>
  [
    j.quality.resolution,
    j.quality.source && SOURCE[j.quality.source],
    j.quality.codec,
    j.quality.hdr !== "sdr" ? j.quality.hdr.toUpperCase().replace("+", " + ") : "",
    gb(j.torrent?.sizeBytes ?? j.release.sizeBytes),
  ].filter(Boolean);
const SOURCE: Record<NonNullable<JobRow["quality"]["source"]>, string> = {
  remux: "Remux",
  bluray: "Blu-ray",
  web: "WEB",
  hdtv: "HDTV",
  dvd: "DVD",
  cam: "CAM",
};
const subline = (j: JobRow) => {
  if (j.state === "downloading")
    return j.torrent
      ? [j.torrent.paused ? "Paused" : mbs(j.torrent.rateDown) || "—", eta(j) ? `${eta(j)} left` : "", ...quality(j)]
          .filter(Boolean)
          .join(" · ")
      : "Not in client";
  return [j.state === "failed" && j.reason ? j.reason : "", ...quality(j)].filter(Boolean).join(" · ");
};

// Seeding counts the torrent's ratio toward the configured target.
const Row = ({
  j,
  seedRatio,
  onOpen,
  onDismiss,
}: {
  j: JobRow;
  seedRatio?: number;
  onOpen: (j: JobRow) => void;
  onDismiss?: (j: JobRow) => void;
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
            ? j.torrent && `${Math.round(j.torrent.progress * 100)}%`
            : j.state === "imported"
              ? "Seeding"
              : ago(j.updatedAt)}
        </span>
      </div>
      {j.state === "downloading" && <Progress value={(j.torrent?.progress ?? 0) * 100} className="mt-1.5 h-1" />}
      {j.state === "imported" && j.torrent && seedRatio && (
        <Progress
          aria-label={`Ratio ${j.torrent.ratio.toFixed(2)} of ${seedRatio}`}
          value={Math.min(100, (j.torrent.ratio / seedRatio) * 100)}
          className="mt-1.5 h-1"
        />
      )}
      <div
        className={cn("mt-0.5 truncate text-xs text-muted-foreground", j.state === "failed" && "text-destructive/80")}
      >
        {subline(j)}
      </div>
    </button>
    {onDismiss && (
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground"
        aria-label={`Dismiss ${label(j)}`}
        onClick={() => onDismiss(j)}
      >
        <X aria-hidden className="size-3.5" />
      </Button>
    )}
    {isActive(j) && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Actions for ${label(j)}`}>
            <MoreHorizontal aria-hidden className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {j.state === "downloading" ? (
            <>
              {j.torrent && (
                <DropdownMenuItem onClick={() => void pause(j, !j.torrent?.paused)}>
                  {j.torrent.paused ? "Resume" : "Pause"}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onClick={() => void abandon(j, false)}>
                Cancel download
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuItem onClick={() => void abandon(j, true)}>Stop seeding</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => void abandon(j, false)}>
                Delete download
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    )}
  </m.li>
);

// Runs and downloads share the list, so a run's subline says it is one.
const REASON: Record<RunView["kind"], string> = {
  import: "after download",
  manual: "",
  reindex: "for playback",
};
const what = (r: RunView) => `${r.pending > 0 ? "Processing" : "Processed"} ${REASON[r.kind]}`.trim();
const ENRICHER: Record<string, string> = {
  keyframes: "Indexing",
  trickplay: "Preview thumbnails",
  subtitles: "Subtitles",
  subtitle_timing: "Subtitle timing",
  skips: "Skip intro & credits",
};
const enricherName = (e: string) => ENRICHER[e] ?? e;

// One enrichment request: how far along, how long to go, what it is on
// right now. Failures are worth a line each; the queue is a number.
const RunRow = ({ r, onDismiss }: { r: RunView; onDismiss?: (r: RunView) => void }) => {
  const [showFailed, setShowFailed] = useState(false);
  const active = r.pending > 0;
  const settled = r.done + r.failed;
  const tail = r.failed ? `${r.failed} failed` : "";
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
        aria-label={active ? "running" : r.failed ? "finished with failures" : "finished"}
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
              ? `${Math.round((settled / r.total) * 100)}%${r.etaMs !== undefined ? ` · ${left(r.etaMs / 1000)} left` : ""}`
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
            {x.ratio !== undefined ? ` · ${Math.round(x.ratio * 100)}%` : ""}
          </div>
        ))}
        {r.failures.length > 0 && (
          <button
            type="button"
            className="mt-0.5 text-xs text-destructive/80 hover:underline"
            onClick={() => setShowFailed((v) => !v)}
          >
            {showFailed ? "Hide failures" : `Show ${r.failures.length} failed`}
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
          size="icon"
          className="size-7 shrink-0 text-muted-foreground"
          aria-label={`Dismiss ${r.label}`}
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
  onOpen: (j: JobRow) => void;
};

// Everything the daemon has done or is doing, newest first: the web `status`.
export const ActivitySheet = ({ open, onOpenChange, snap, onOpen }: SheetProps) => {
  const [all, setAll] = useState(false);
  const h = useHidden();
  const jobs = snap?.jobs ?? [];
  const runs = snap?.runs ?? [];
  const active = jobs.filter(isActive).toSorted((a, b) => b.id - a.id);
  const processing = runs.filter((r) => r.pending > 0);
  // Downloads and enrichment runs that are over, interleaved by when.
  const recent = [
    ...jobs.filter((j) => !isActive(j) && !hidden(j, h.jobs, h)).map((j) => ({ at: j.updatedAt, job: j })),
    ...runs.filter((r) => r.pending === 0 && !hidden(r, h.runs, h)).map((r) => ({ at: r.updatedAt, run: r })),
  ].toSorted((a, b) => b.at.localeCompare(a.at));
  const shown = all ? recent : recent.slice(0, 15);
  const clear = () => recent[0] && clearActivity(recent[0].at);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" aria-describedby={undefined} className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Activity</SheetTitle>
        </SheetHeader>
        <div className="space-y-6 px-4 pb-6">
          <section>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Active</h3>
            {active.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">Nothing in flight.</p>
            ) : (
              <ul className="divide-y">
                <AnimatePresence initial={false}>
                  {active.map((j) => (
                    <Row key={j.id} j={j} seedRatio={snap?.seedRatio} onOpen={onOpen} />
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </section>
          {processing.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Processing</h3>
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
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recent</h3>
              {recent.length > 0 && (
                <Button variant="ghost" size="sm" className="h-6 px-2 text-xs text-muted-foreground" onClick={clear}>
                  Clear
                </Button>
              )}
            </div>
            {recent.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">Nothing recent.</p>
            ) : (
              <>
                <ul className="divide-y">
                  <AnimatePresence initial={false}>
                    {shown.map((x) =>
                      "job" in x ? (
                        <Row key={`job-${x.job.id}`} j={x.job} onOpen={onOpen} onDismiss={(j) => dismiss([j.id])} />
                      ) : (
                        <RunRow key={`run-${x.run.id}`} r={x.run} onDismiss={(r) => dismissRuns([r.id])} />
                      ),
                    )}
                  </AnimatePresence>
                </ul>
                {recent.length > shown.length && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-2 h-7 text-xs text-muted-foreground"
                    onClick={() => setAll(true)}
                  >
                    Show all {recent.length}
                  </Button>
                )}
              </>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
};
