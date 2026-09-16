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
import { ago, dismiss, eta, gb, isActive, mbs, useDismissed } from "@/model";
import type { Indexing, JobRow } from "@skoop/api";

const label = (j: JobRow) => `${j.item?.title ?? j.imdbId}${j.episodeKey ? ` ${j.episodeKey}` : ""}`;

export const abandon = async (j: JobRow, keepFiles: boolean) => {
  const r = await api.abandon(j.id, keepFiles);
  if (r.ok) toast(`Removed ${label(j)}`, { description: keepFiles ? "files kept" : "torrent and data deleted" });
  else toast.error(`Could not remove job ${j.id}`, { description: r.error.message });
};

// "Sync": ask the torrent client what finished and import it — what the
// daemon does on its own every few minutes and on every hook.
export const sync = () =>
  void api.process().then((r) =>
    r.ok
      ? toast("Synced with the torrent client", {
          description: `${r.data.length} download${r.data.length === 1 ? "" : "s"} checked`,
        })
      : toast.error("Sync failed", { description: r.error.message }),
  );

const StateIcon = ({ j }: { j: JobRow }) => (
  <span role="img" aria-label={j.state === "imported" ? "seeding" : j.state}>
    {j.state === "downloading" ? (
      <ArrowDown className="size-3.5 text-info" />
    ) : j.state === "imported" ? (
      <ArrowUp className="size-3.5 text-success" />
    ) : j.state === "done" ? (
      <Check className="size-3.5 text-success" />
    ) : (
      <X className="size-3.5 text-destructive" />
    )}
  </span>
);

const Row = ({ j, onOpen, onDismiss }: { j: JobRow; onOpen: (j: JobRow) => void; onDismiss?: (j: JobRow) => void }) => (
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
      className="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm">{label(j)}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {j.state === "downloading"
            ? j.torrent
              ? `${Math.round(j.torrent.progress * 100)}% · ${mbs(j.torrent.rateDown) || "—"}${eta(j) ? ` · ${eta(j)}` : ""}`
              : "not in client"
            : j.state === "imported"
              ? `seeding${j.torrent ? ` · ratio ${j.torrent.ratio.toFixed(2)}` : ""}`
              : ago(j.updatedAt)}
        </span>
      </div>
      {j.state === "downloading" && <Progress value={(j.torrent?.progress ?? 0) * 100} className="mt-1.5 h-1" />}
      <div
        className={cn("mt-0.5 truncate text-xs text-muted-foreground", j.state === "failed" && "text-destructive/80")}
      >
        {j.state === "failed" && j.reason ? `${j.reason} · ` : ""}
        {j.release.title}
        {j.torrent?.sizeBytes || j.release.sizeBytes ? ` · ${gb(j.torrent?.sizeBytes ?? j.release.sizeBytes)}` : ""}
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
          <DropdownMenuItem onClick={() => void api.enrich(j.id).then(() => toast("Looking for subtitles again"))}>
            Retry subtitles
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void abandon(j, true)}>Remove, keep files</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => void abandon(j, false)}>
            Remove and delete data
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )}
  </m.li>
);

const IndexingRow = ({ x, title }: { x: Indexing; title: string }) => (
  <m.li
    layout
    initial={{ opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0 }}
    transition={{ type: "spring", stiffness: 400, damping: 34 }}
    className="flex items-start gap-3 py-2.5"
  >
    <span role="img" aria-label={x.state === "failed" ? "failed" : "indexing"} className="mt-1">
      {x.state === "failed" ? (
        <X className="size-3.5 text-destructive" />
      ) : (
        <Loader2 className="size-3.5 animate-spin text-info" />
      )}
    </span>
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-medium">
        {title}
        {x.episodeKey ? ` ${x.episodeKey}` : ""}
      </div>
      <div className="truncate text-xs text-muted-foreground">
        {x.state === "failed"
          ? `indexing failed${x.error ? ` · ${x.error}` : ""}`
          : x.ratio === undefined
            ? `indexing for playback · ${x.name}`
            : `indexing ${Math.round(x.ratio * 100)}% · ${x.name}`}
      </div>
      {x.ratio !== undefined && <Progress value={x.ratio * 100} className="mt-1.5 h-1" />}
    </div>
  </m.li>
);

type SheetProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  snap?: Snapshot;
  titles: Map<string, string>;
  onOpen: (j: JobRow) => void;
};

// Everything the daemon has done or is doing, newest first: the web `status`.
export const ActivitySheet = ({ open, onOpenChange, snap, titles, onOpen }: SheetProps) => {
  const [all, setAll] = useState(false);
  const dismissed = useDismissed();
  const jobs = snap?.jobs ?? [];
  const indexing = snap?.indexing ?? [];
  const active = jobs.filter(isActive).toSorted((a, b) => b.id - a.id);
  const recent = jobs
    .filter((j) => !isActive(j) && !dismissed.has(j.id))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const shown = all ? recent : recent.slice(0, 15);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" aria-describedby={undefined} className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Downloads</SheetTitle>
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
                    <Row key={j.id} j={j} onOpen={onOpen} />
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </section>
          {indexing.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Indexing</h3>
              <ul className="divide-y">
                <AnimatePresence initial={false}>
                  {indexing.map((x) => (
                    <IndexingRow key={`${x.imdbId}/${x.name}`} x={x} title={titles.get(x.imdbId) ?? x.imdbId} />
                  ))}
                </AnimatePresence>
              </ul>
            </section>
          )}
          <section>
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recent</h3>
              {recent.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs text-muted-foreground"
                  onClick={() => dismiss(recent.map((j) => j.id))}
                >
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
                    {shown.map((j) => (
                      <Row key={j.id} j={j} onOpen={onOpen} onDismiss={(x) => dismiss([x.id])} />
                    ))}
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
