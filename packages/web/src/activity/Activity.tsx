import { ArrowDown, ArrowUp, Check, Download, Play, X, MoreHorizontal } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  toast,
  Button,
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
  Input,
  EmptyState,
  Heading,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MediaRow,
  IconButton,
  ProgressLine,
  Sheet,
  SheetContent,
  SheetTitle,
  Spinner,
  cn,
  snappy,
} from "@skoop/ui";
import { useLocation } from "wouter";
import { Poster } from "@/shared/Poster";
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
import { gettingReady, inFlightWords, playTarget, ready, type Ready, readyWords } from "@/activity/tray";
import { ago, eta, left, list, mbs, percent, shortKey, size, SOURCE } from "@/shared/format";
import { artOf } from "@/library/card";
import { counts, type Title } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { invoker } from "@/Overlays";
import type {
  DownloadDetail,
  DownloadFile,
  DownloadRow,
  ItemDetail,
  MediaFile,
  RunView,
  Snapshot,
  TorrentFile,
} from "@skoop/contract";
import { useLive } from "@/api/status";
import { nativeMenu } from "@/player/native";
import { useWatch } from "@/api/watch";
import { downloads } from "@/api/downloads";
import { items } from "@/api/items";
import { can } from "@/auth/session";
import { playPath } from "@/routes";
import { BEST, ReleasePicker, releaseKey } from "@/title/ReleasePicker";

const label = (j: DownloadRow) => `${j.item?.title ?? j.imdbId}${j.episodeKey ? ` ${shortKey(j.episodeKey)}` : ""}`;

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

// What the release name promises, in the order people read it.
const quality = (j: DownloadRow) =>
  [
    j.quality.resolution,
    j.quality.source && SOURCE[j.quality.source],
    j.quality.codec,
    j.quality.hdr !== "sdr" ? j.quality.hdr.toUpperCase().replace("+", " + ") : "",
    // A torrent knows its size only once it has metadata.
    size(j.torrent?.sizeBytes || j.release.sizeBytes),
  ].filter(Boolean);
// The numbers the plain words leave out, for whoever opens Details.
const numbers = (j: DownloadRow) =>
  j.torrent
    ? [
        j.torrent.queued
          ? msg.fetching_metadata()
          : j.torrent.paused
            ? msg.paused()
            : mbs(j.torrent.rateDown) ||
              msg.nothing_received_for({
                time: left(Math.max(0, (Date.now() - Date.parse(j.progressAt ?? j.createdAt)) / 1000)),
              }),
        j.torrent.sizeBytes ? `${size(j.torrent.progress * j.torrent.sizeBytes)} / ${size(j.torrent.sizeBytes)}` : "",
        eta(j) ? msg.time_left({ time: eta(j) }) : "",
        j.client === "builtin" ? "" : j.client,
      ]
        .filter(Boolean)
        .join(" · ")
    : msg.not_in_client();

const reannounce = async (j: DownloadRow) => {
  await downloads.reannounce(j.id).match(
    () => toast(msg.finding_more_peers({ name: label(j) })),
    (f) => toast.error(msg.could_not_find_more_peers({ name: label(j) }), { description: f.message }),
  );
};

const PeerInput = ({ j }: { j: DownloadRow }) => {
  const [addr, setAddr] = useState("");
  const add = async () => {
    await downloads.addPeer(j.id, addr.trim()).match(
      ({ added }) => {
        toast(added ? msg.peer_added({ addr: addr.trim() }) : msg.peer_known({ addr: addr.trim() }));
        setAddr("");
      },
      (f) => toast.error(msg.could_not_add_peer({ addr: addr.trim() }), { description: f.message }),
    );
  };
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (addr.trim()) void add();
      }}
    >
      <Input
        size="sm"
        value={addr}
        onChange={(e) => setAddr(e.target.value)}
        placeholder={msg.peer_addr_placeholder()}
        aria-label={msg.peer_addr()}
        className="w-36 font-mono"
      />
      <Button type="submit" variant="outline" size="xs" disabled={!addr.trim()}>
        {msg.add_peer()}
      </Button>
    </form>
  );
};

const fileName = (f: { key?: string; name: string }) => f.key ?? f.name;
const SWARM_POLL_MS = 3_000;

// What a torrent is made of and who it talks to. Files ride on the snapshot
// by name; the detail, asked for again every few seconds while this is open
// (it unmounts with the sheet), adds the folders they sit in and the peers
// and trackers its client reports.
const Details = ({ j }: { j: DownloadRow }) => {
  const [swarm, setSwarm] = useState<
    Pick<DownloadDetail, "swarm" | "reannounce" | "addPeer"> & { files?: TorrentFile[] }
  >();
  useEffect(() => {
    let live = true;
    const load = () =>
      void downloads
        .get(j.id)
        .map(
          (d) =>
            live && setSwarm({ swarm: d.swarm, reannounce: d.reannounce, addPeer: d.addPeer, files: d.torrent?.files }),
        );
    load();
    const t = setInterval(load, SWARM_POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [j.id]);
  const files: (DownloadFile & { path?: string })[] = (
    swarm?.files?.map((f) => ({ ...f, name: f.path.split("/").at(-1) ?? f.path })) ??
    j.torrent?.files ??
    []
  ).toSorted((a, b) => fileName(a).localeCompare(fileName(b)));
  const peers = swarm?.swarm?.peers ?? [];
  const trackers = swarm?.swarm?.trackers ?? [];
  return (
    <div className="space-y-3 pb-1 pt-2 text-meta">
      {files.length > 0 && (
        <section>
          <Heading as="h4" variant="eyebrow" className="mb-1">
            {msg.files()}
          </Heading>
          <ul className="space-y-1">
            {files.map((f) => {
              const ratio = f.bytes > 0 ? f.doneBytes / f.bytes : 0;
              return (
                <li key={f.path ?? f.name} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate" title={f.path ?? f.name}>
                    {f.key ? shortKey(f.key) : f.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{size(f.bytes)}</span>
                  <ProgressLine value={ratio} tone="download" className="w-10 shrink-0 sm:w-16" />
                  <span className="w-9 shrink-0 text-right tabular-nums text-muted-foreground">{percent(ratio)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {swarm === undefined ? (
        <Spinner size="sm" label={msg.loading()} className="text-muted-foreground" />
      ) : swarm.swarm === undefined ? (
        <p className="text-muted-foreground">{msg.swarm_not_reported()}</p>
      ) : (
        <>
          <section>
            <Heading as="h4" variant="eyebrow" className="mb-1">
              {peers.length ? msg.n_peers({ count: peers.length }) : msg.peers()}
            </Heading>
            {(swarm.reannounce || swarm.addPeer) && can("downloads:write") && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                {swarm.reannounce && (
                  <Button variant="outline" size="xs" onClick={() => void reannounce(j)}>
                    {msg.find_more_peers()}
                  </Button>
                )}
                {swarm.addPeer && <PeerInput j={j} />}
              </div>
            )}
            {peers.length === 0 ? (
              <p className="text-muted-foreground">{msg.no_peers()}</p>
            ) : (
              <ul className="space-y-1">
                {peers.map((p) => (
                  <li key={p.addr} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate tabular-nums">
                      {p.addr}
                      {p.client && <span className="text-muted-foreground"> · {p.client}</span>}
                    </span>
                    {p.rateDown ? (
                      <span className="flex shrink-0 items-center gap-0.5 tabular-nums text-muted-foreground">
                        <ArrowDown role="img" aria-label={msg.rate_down()} className="size-3" />
                        {mbs(p.rateDown)}
                      </span>
                    ) : null}
                    {p.rateUp ? (
                      <span className="flex shrink-0 items-center gap-0.5 tabular-nums text-muted-foreground">
                        <ArrowUp role="img" aria-label={msg.rate_up()} className="size-3" />
                        {mbs(p.rateUp)}
                      </span>
                    ) : null}
                    {p.progress !== undefined && (
                      <span className="w-9 shrink-0 text-right tabular-nums text-muted-foreground">
                        {percent(p.progress)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {trackers.length > 0 && (
            <section>
              <Heading as="h4" variant="eyebrow" className="mb-1">
                {msg.trackers()}
              </Heading>
              <ul className="space-y-1">
                {trackers.map((t) => (
                  <li key={t.url} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate" title={t.url}>
                      {t.url}
                    </span>
                    {(t.status || t.peers !== undefined) && (
                      <span className="shrink-0 text-muted-foreground">
                        {[t.status, t.peers !== undefined ? msg.n_peers({ count: t.peers }) : ""]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
};

const Name = ({ children, onOpen }: { children: string; onOpen: () => void }) => (
  <button
    type="button"
    onClick={onOpen}
    className="min-w-0 truncate rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
  >
    {children}
  </button>
);

const rowMotion = {
  layout: true,
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0 },
  transition: snappy(),
} as const;

// One title with something downloading: what is ready, what plays, how long.
const InFlight = ({
  t,
  files,
  next,
  onOpen,
  onPlay,
  onSwap,
}: {
  t: Title;
  files?: MediaFile[];
  next?: string;
  onOpen: (j: DownloadRow) => void;
  onPlay: (imdbId: string, key: string) => void;
  onSwap: (j: DownloadRow) => void;
}) => {
  const target = files && playTarget(files, next);
  const short = target && (target.key === "movie" ? "" : shortKey(target.key));
  const words = inFlightWords(t, target?.arriving ? short : undefined);
  const first = t.downloads[0];
  const write = can("downloads:write");
  const torrents = t.downloads.flatMap((j) => (j.torrent && !j.torrent.queued ? [j.torrent] : []));
  if (!first) return null;
  const paused = torrents.every((x) => x.paused);
  const actions = !write
    ? []
    : [
        ...t.downloads.map((j) => ({
          id: `swap-${j.id}`,
          label:
            t.downloads.length > 1
              ? msg.tray_choose_version_of({ what: j.episodeKey ? shortKey(j.episodeKey) : label(j) })
              : msg.tray_choose_version(),
          destructive: false,
          run: () => onSwap(j),
        })),
        ...(torrents.length > 0
          ? [
              {
                id: "pause",
                label: paused ? msg.resume() : msg.pause(),
                destructive: false,
                run: () => {
                  for (const j of t.downloads) if (j.torrent && !j.torrent.queued) void pause(j, !paused);
                },
              },
            ]
          : []),
        {
          id: "cancel",
          label: msg.cancel_download(),
          destructive: true,
          run: () => {
            for (const j of t.downloads) void abandon(j, false);
          },
        },
      ];
  return (
    <Disclosure asChild>
      <m.li
        {...rowMotion}
        onContextMenu={nativeMenu(actions)}
        className={cn("rounded-lg p-2.5 hover:bg-muted", words.waiting && "opacity-60")}
      >
        <MediaRow
          size="md"
          thumb={
            <button type="button" tabIndex={-1} aria-hidden onClick={() => onOpen(first)} className="block w-full">
              <Poster
                imdbId={t.imdbId}
                title=""
                src={artOf(t)}
                className={cn("aspect-video rounded-md", words.waiting && "brightness-60 grayscale")}
              />
            </button>
          }
          title={<Name onOpen={() => onOpen(first)}>{t.title}</Name>}
          trailing={
            <>
              {words.waiting && write && !target && t.downloads.length === 1 && (
                <Button variant="secondary" size="xs" onClick={() => onSwap(first)}>
                  {msg.tray_try_another()}
                </Button>
              )}
              {target && (
                <Button
                  variant="secondary"
                  size="xs"
                  aria-label={msg.tray_play_name({ name: short ? `${t.title} ${short}` : t.title })}
                  onClick={() => onPlay(t.imdbId, target.key)}
                >
                  <Play aria-hidden className="size-3 fill-current" />
                  {short || msg.tray_play()}
                </Button>
              )}
              {write && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton size="xs" label={msg.actions_for({ name: t.title })}>
                      <MoreHorizontal aria-hidden />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {actions.map((a) => (
                      <DropdownMenuItem key={a.id} variant={a.destructive ? "destructive" : undefined} onClick={a.run}>
                        {a.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          }
        >
          <div className={cn("mt-0.5 text-2xs text-muted-foreground", words.waiting && "text-warning")}>
            {words.text}
          </div>
          <ProgressLine
            value={words.ratio}
            tone={words.waiting ? "stalled" : "download"}
            live={!words.waiting}
            className="my-1.5"
          />
          <DisclosureTrigger>{msg.tray_details()}</DisclosureTrigger>
        </MediaRow>
        <DisclosureContent className="sm:pl-27">
          {t.downloads.map((j) => (
            <div key={j.id} className="pt-2 text-meta">
              <div className="font-mono text-muted-foreground">
                {[t.downloads.length > 1 && j.episodeKey ? shortKey(j.episodeKey) : "", numbers(j)]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              <div className="truncate font-mono text-muted-foreground" title={j.release.title}>
                {j.release.title}
              </div>
              <div className="text-muted-foreground">{quality(j).join(" · ")}</div>
              {j.torrent && <Details j={j} />}
            </div>
          ))}
        </DisclosureContent>
      </m.li>
    </Disclosure>
  );
};

// A title with nothing left in flight: ready, sharing back, or failed.
const Settled = ({ r, seedRatio, onOpen }: { r: Ready; seedRatio?: number; onOpen: (j: DownloadRow) => void }) => {
  const first = r.jobs[0];
  const seeding = r.jobs.filter((j) => j.state === "imported");
  const settled = r.jobs.filter((j) => j.state !== "imported");
  const failed = r.jobs.some(isFailure);
  const ratio = seeding.flatMap((j) => (j.torrent ? [j.torrent.ratio] : []));
  if (!first) return null;
  const actions =
    seeding.length > 0 && can("downloads:write")
      ? [
          {
            id: "seed",
            label: msg.stop_seeding(),
            destructive: false,
            run: () => {
              for (const j of seeding) void abandon(j, true);
            },
          },
          {
            id: "delete",
            label: msg.delete_download(),
            destructive: true,
            run: () => {
              for (const j of seeding) void abandon(j, false);
            },
          },
        ]
      : [];
  return (
    <m.li {...rowMotion} onContextMenu={nativeMenu(actions)} className="rounded-lg p-2.5 hover:bg-muted">
      <MediaRow
        size="md"
        thumb={
          <button type="button" tabIndex={-1} aria-hidden onClick={() => onOpen(first)} className="block w-full">
            <Poster imdbId={r.imdbId} title="" src={r.art} className="aspect-video rounded-md" />
          </button>
        }
        title={<Name onOpen={() => onOpen(first)}>{r.title}</Name>}
        trailing={
          <>
            {settled.length > 0 && (
              <IconButton
                size="xs"
                className="shrink-0 text-muted-foreground"
                label={msg.dismiss_name({ name: r.title })}
                onClick={() => dismiss(settled.map((j) => j.id))}
              >
                <X aria-hidden className="size-3.5" />
              </IconButton>
            )}
            {actions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton size="xs" label={msg.actions_for({ name: r.title })}>
                    <MoreHorizontal aria-hidden />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {actions.map((a) => (
                    <DropdownMenuItem key={a.id} variant={a.destructive ? "destructive" : undefined} onClick={a.run}>
                      {a.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      >
        <div className={cn("mt-0.5 flex items-center gap-1 text-2xs", failed ? "text-destructive/80" : "text-success")}>
          {failed ? <X aria-hidden className="size-3 shrink-0" /> : <Check aria-hidden className="size-3 shrink-0" />}
          <span className="min-w-0 truncate">{readyWords(r)}</span>
        </div>
        <div className="text-2xs text-muted-foreground">{ago(r.at)}</div>
        {seedRatio !== undefined && seedRatio > 0 && ratio.length > 0 && (
          <div className="text-2xs text-muted-foreground">
            {msg.ratio_of({ ratio: Math.min(...ratio).toFixed(2), target: seedRatio })}
          </div>
        )}
      </MediaRow>
    </m.li>
  );
};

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
      transition={snappy()}
      className="flex items-start gap-3 p-2.5"
    >
      <span
        role="img"
        aria-label={active ? msg.run_running() : r.failed ? msg.run_finished_with_failures() : msg.run_finished()}
        className="mt-1 grid size-5 shrink-0 place-items-center"
      >
        {active ? (
          <Spinner size="sm" className="text-primary" />
        ) : r.failed ? (
          <X className="size-3.5 text-destructive" />
        ) : (
          <Check className="size-3.5 text-success" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-body">{r.label}</span>
          <span className="shrink-0 text-meta tabular-nums text-muted-foreground">
            {active
              ? [percent(settled / r.total), r.etaMs !== undefined ? msg.time_left({ time: left(r.etaMs / 1000) }) : ""]
                  .filter(Boolean)
                  .join(" · ")
              : ago(r.updatedAt)}
          </span>
        </div>
        {active && <ProgressLine value={settled / r.total} className="mt-1.5" />}
        <div className={cn("mt-0.5 truncate text-meta text-muted-foreground")}>
          {[what(r), tail].filter(Boolean).join(" · ")}
        </div>
        {r.running.map((x) => (
          <div key={`${x.enricher}/${x.name}`} className="truncate text-meta text-muted-foreground">
            {enricherName(x.enricher)} · {x.name}
            {x.ratio !== undefined ? ` · ${percent(x.ratio)}` : ""}
          </div>
        ))}
        {r.failures.length > 0 && (
          <button
            type="button"
            className="mt-0.5 text-meta text-destructive/80 hover:underline"
            onClick={() => setShowFailed((v) => !v)}
          >
            {showFailed ? msg.hide_failures() : msg.show_n_failed({ count: r.failures.length })}
          </button>
        )}
        {showFailed &&
          r.failures.map((f) => (
            <div key={`${f.enricher}/${f.name}`} className="truncate text-meta text-destructive/80">
              {enricherName(f.enricher)} · {f.name}
              {f.error ? ` · ${f.error}` : ""}
            </div>
          ))}
      </div>
      {onDismiss && (
        <IconButton
          size="xs"
          className="shrink-0 text-muted-foreground"
          label={msg.dismiss_name({ name: r.label })}
          onClick={() => onDismiss(r)}
        >
          <X aria-hidden className="size-3.5" />
        </IconButton>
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

const FILES_POLL_MS = 5_000;
// What of each title plays already: asked only for downloads whose client
// plays a file while it arrives, again every few seconds while the tray is open.
const usePlayable = (imdbIds: string[]) => {
  const [files, setFiles] = useState<Record<string, MediaFile[]>>({});
  const key = imdbIds.join(" ");
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = () => {
      for (const id of key.split(" "))
        void items.files(id).map((fs) => live && setFiles((was) => ({ ...was, [id]: fs })));
    };
    load();
    const t = setInterval(load, FILES_POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [key]);
  return files;
};

// Section labels stay put while the list scrolls under them.
const HEAD = "sticky top-0 z-(--z-raised) bg-popover/95 px-2.5 py-2";

const Tray = ({ snap, onOpen }: Pick<SheetProps, "snap" | "onOpen">) => {
  const [all, setAll] = useState(false);
  const [, navigate] = useLocation();
  const h = useHidden();
  const next = useWatch((s) => s.watch?.next);
  const inFlight = gettingReady(snap, h);
  const done = ready(snap, h);
  const runs = snap?.runs ?? [];
  const processing = runs.filter((r) => r.pending > 0);
  // A finished run only echoes the download it followed, unless something in it failed.
  const failedRuns = runs.filter((r) => r.pending === 0 && r.failed > 0 && !hidden(r, h.runs, h));
  const shown = all ? done : done.slice(0, 15);
  const newest = [...done.map((r) => r.at), ...failedRuns.map((r) => r.updatedAt)].toSorted().at(-1);
  const files = usePlayable(inFlight.filter((t) => t.downloads.some((j) => j.stream)).map((t) => t.imdbId));
  const [swapping, setSwapping] = useState<{ j: DownloadRow; detail: ItemDetail }>();
  const openSwap = (j: DownloadRow) =>
    void items.get(j.imdbId).match(
      (detail) => setSwapping({ j, detail }),
      (f) => toast.error(msg.could_not_load_name({ name: label(j) }), { description: f.message }),
    );
  return (
    <div className="p-2">
      <section>
        <Heading as="h3" variant="eyebrow" className={HEAD}>
          {msg.tray_getting_ready()}
        </Heading>
        {inFlight.length === 0 ? (
          <EmptyState size="sm" icon={<Download />} title={msg.tray_nothing()} />
        ) : (
          <ul>
            <AnimatePresence initial={false}>
              {inFlight.map((t) => (
                <InFlight
                  key={t.imdbId}
                  t={t}
                  files={files[t.imdbId]}
                  next={next?.[t.imdbId]}
                  onOpen={onOpen}
                  onPlay={(id, key) => navigate(playPath(id, key))}
                  onSwap={openSwap}
                />
              ))}
            </AnimatePresence>
          </ul>
        )}
      </section>
      {processing.length > 0 && (
        <section>
          <Heading as="h3" variant="eyebrow" className={HEAD}>
            {msg.processing()}
          </Heading>
          <ul>
            <AnimatePresence initial={false}>
              {processing.map((r) => (
                <RunRow key={r.id} r={r} />
              ))}
            </AnimatePresence>
          </ul>
        </section>
      )}
      {(done.length > 0 || failedRuns.length > 0) && (
        <section>
          <div className={cn(HEAD, "flex items-center justify-between py-1 pr-0")}>
            <Heading as="h3" variant="eyebrow">
              {msg.tray_ready()}
            </Heading>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-meta text-muted-foreground"
              onClick={() => newest && clearActivity(newest)}
            >
              {msg.clear()}
            </Button>
          </div>
          <ul>
            <AnimatePresence initial={false}>
              {shown.map((r) => (
                <Settled key={r.imdbId} r={r} seedRatio={snap?.seedRatio} onOpen={onOpen} />
              ))}
              {failedRuns.map((r) => (
                <RunRow key={`run-${r.id}`} r={r} onDismiss={(x) => dismissRuns([x.id])} />
              ))}
            </AnimatePresence>
          </ul>
          {done.length > shown.length && (
            <Button variant="ghost" size="xs" className="mx-2.5 text-muted-foreground" onClick={() => setAll(true)}>
              {msg.show_all_n({ count: done.length })}
            </Button>
          )}
        </section>
      )}
      {swapping && <Swap {...swapping} onClose={() => setSwapping(undefined)} />}
    </div>
  );
};

// The downloads tray: titles in plain words, numbers behind Details. A panel
// that drops from the header, or a bottom sheet you can flick away on a phone.
export const ActivitySheet = ({ open, onOpenChange, snap, onOpen }: SheetProps) => {
  // Opened by route, it has no Radix trigger to give focus back to.
  const from = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    if (open) from.current = invoker();
  }, [open]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        anchored
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // Left for a title or the player, that page has taken focus already.
          if (document.activeElement !== document.body) return;
          (from.current?.isConnected ? from.current : document.getElementById("main"))?.focus({ preventScroll: true });
        }}
        showCloseButton={false}
        // No trigger to drop from: the panel sits under the header, right edge on the header's content edge
        // (Library.tsx: max-w-page, px-6 / px-14), and stops that gutter short of the window's bottom.
        className="gap-0 overflow-y-auto bg-popover/95 sm:top-16 sm:right-6 sm:max-h-[min(var(--panel-max-h),100dvh-(--spacing(22)))] sm:w-100 lg:right-[max(--spacing(14),(100%-var(--container-page))/2+--spacing(14))] lg:max-h-[min(var(--panel-max-h),100dvh-(--spacing(30)))]" // token-exempt: /2 halves the margin around the centred page
      >
        <SheetTitle className="sr-only">{msg.tray_title()}</SheetTitle>
        <Tray snap={snap} onOpen={onOpen} />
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
