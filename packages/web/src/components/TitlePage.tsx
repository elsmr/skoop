import {
  ArrowLeft,
  Cast,
  Check,
  ChevronDown,
  Download,
  Loader2,
  Pause,
  Play,
  Repeat,
  Rss,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, useInView } from "motion/react";
import * as m from "motion/react-m";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import {
  type AddRequest,
  api,
  type Candidates,
  type CastState,
  type ItemDetail,
  type MediaFile,
  mediaUrl,
  type PlayLink,
  type Snapshot,
  type WatchState,
} from "@/api";
import { can } from "@/auth";
import { Logo } from "@/components/Logo";
import { Ratings } from "@/components/Marks";
import { Poster, posterId } from "@/components/Poster";
import { CandidateList, Seasons } from "@/components/Seasons";
import { settingsPath } from "@/components/settings/Settings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { cap, gb, isActive, runtime, today } from "@/model";
import type { Follow, JobRow, MediaItem } from "@skoop/api";

// What the card or search hit already knew, so the header paints before the detail arrives.
export type Seed = { title: string; year?: number; kind: MediaItem["kind"]; poster?: string };
export const seedOf = (t: Seed): Seed => ({ title: t.title, year: t.year, kind: t.kind, poster: t.poster });
// Travels in history.state, which anything on the page can write.
export const asSeed = (s: unknown): Seed | undefined => {
  if (typeof s !== "object" || s === null) return undefined;
  const o: Record<string, unknown> = { ...s };
  return typeof o.title === "string" && (o.kind === "movie" || o.kind === "show")
    ? {
        title: o.title,
        kind: o.kind,
        year: typeof o.year === "number" ? o.year : undefined,
        poster: typeof o.poster === "string" ? o.poster : undefined,
      }
    : undefined;
};
type Props = {
  imdbId: string;
  seed?: Seed;
  // The library card is already on screen, so the poster can fly from it.
  fromCard?: boolean;
  snap?: Snapshot;
  player?: string;
  customPlayer?: string;
  watch?: WatchState;
  onWatch: () => void;
  // Cast devices the daemon sees; `onPlay` with one opens the player as its remote.
  cast?: CastState;
  onPlay: (file: MediaFile, castTo?: string) => void;
  onClose: () => void;
};

// Players configured as loopback live on the same box as the daemon; from
// another machine that address is this page's host.
const reachable = (url: string) => {
  const u = new URL(url);
  if (["127.0.0.1", "localhost", "0.0.0.0"].includes(u.hostname)) u.hostname = window.location.hostname;
  return u.toString();
};

// Every way this title can be played, the preferred one first: the built-in
// player, each TV the daemon can cast to, each media server that has it, and
// the user's own app opened with the file's address. Servers open in a new
// tab, the rest are ours.
type PlayOption = { id: string; label: string; href?: string; run?: () => void };
const playOptions = (o: {
  player?: string;
  customPlayer?: string;
  links: PlayLink[];
  devices: CastState["devices"];
  file?: { imdbId: string; key: string };
  open: (castTo?: string) => void;
}): PlayOption[] => {
  const fileUrl = (f: { imdbId: string; key: string }) =>
    new URL(mediaUrl.file(f.imdbId, f.key), window.location.href).toString();
  const all: PlayOption[] = [
    ...(o.file ? [{ id: "builtin", label: "Play on Skoop", run: () => o.open() }] : []),
    ...(o.file
      ? o.devices.map((d) => ({ id: `cast:${d.id}`, label: `Play on ${d.name}`, run: () => o.open(d.id) }))
      : []),
    ...o.links.map((l) => ({ id: l.player, label: `Play in ${cap(l.player)}`, href: reachable(l.url) })),
    ...(o.file && o.customPlayer?.includes("{url}")
      ? [
          {
            id: "custom",
            label: "Open in your app",
            href: o.customPlayer.replace("{url}", encodeURIComponent(fileUrl(o.file))),
          },
        ]
      : []),
  ];
  const pref = o.player ?? "builtin";
  return all.toSorted((a, b) => Number(b.id === pref) - Number(a.id === pref));
};

const s00 = (n: number) => `S${String(n).padStart(2, "0")}`;

// Human words for a follow scope (core: plan/scope.ts).
export const scopeWords = (scope: string) => {
  if (scope === "*") return "when a good release appears";
  if (scope === "new") return "new episodes as they air";
  if (scope === "all") return "every episode, past and future";
  const from = scope.match(/^from:S(\d+)$/);
  if (from) return `season ${Number(from[1])} onward`;
  const one = scope.match(/^S(\d+)$/);
  if (one) return `season ${Number(one[1])} until complete`;
  return scope;
};

type Choice = { scope: string; title: string; hint: string };

// "What should be grabbed on its own?" — the scopes core supports, in words.
const AutoDialog = ({
  open,
  onOpenChange,
  seasons,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  seasons: number[];
  onPick: (scope: string) => void;
}) => {
  const latest = seasons.at(-1);
  const [season, setSeason] = useState<number | undefined>(latest);
  const [scope, setScope] = useState("new");
  useEffect(() => setSeason(latest), [latest]);
  const choices: Choice[] = [
    {
      scope: "new",
      title: "New episodes as they air",
      hint: "From today on. Nothing you are missing today is fetched.",
    },
    { scope: "all", title: "Everything", hint: "Every aired episode you do not have, and every new one." },
    ...(season !== undefined
      ? [
          {
            scope: `from:${s00(season)}`,
            title: `Season ${season} onward`,
            hint: "Missing episodes from that season, then everything after.",
          },
          {
            scope: s00(season),
            title: `Only season ${season}`,
            hint: "Until that season is complete on disk, then stops.",
          },
        ]
      : []),
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Auto-download</DialogTitle>
          <DialogDescription>
            Skoop checks for matching releases on its own and sends them to your client. Pick what it should cover.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          {choices.map((c) => (
            <button
              key={c.scope}
              onClick={() => setScope(c.scope)}
              className={cn(
                "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-accent/50",
                scope === c.scope && "border-foreground/40 bg-accent/40",
              )}
            >
              <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border">
                {scope === c.scope && <Check className="size-3" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm">{c.title}</span>
                <span className="block text-xs text-muted-foreground">{c.hint}</span>
              </span>
            </button>
          ))}
          {seasons.length > 1 && (
            <div className="flex items-center gap-2 pl-1 pt-1 text-xs text-muted-foreground">
              Season for the last two:
              <select
                value={season}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setSeason(n);
                  setScope((s) => (s.startsWith("from:") ? `from:${s00(n)}` : /^S\d+$/.test(s) ? s00(n) : s));
                }}
                className="h-7 rounded-md border bg-input/30 px-2 text-xs text-foreground"
              >
                {seasons.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => onPick(scope)}>
            <Rss className="size-4" /> Turn on
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const AutoChip = ({
  follow,
  onState,
  onStop,
}: {
  follow: Follow;
  onState: (s: Follow["state"]) => void;
  onStop: () => void;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button
        className={cn(
          "flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors hover:bg-accent/50",
          follow.state === "active" ? "border-success/40 text-success" : "text-muted-foreground",
        )}
      >
        {follow.state === "active" ? <Rss className="size-3.5" /> : <Pause className="size-3.5" />}
        {follow.state === "active"
          ? "Auto-downloading"
          : follow.state === "paused"
            ? "Auto-download paused"
            : "Auto-download finished"}
        <span className="text-muted-foreground">· {scopeWords(follow.scope)}</span>
        <ChevronDown className="size-3 opacity-60" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {follow.state === "active" ? (
        <DropdownMenuItem onClick={() => onState("paused")}>
          <Pause className="size-4" /> Pause
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem onClick={() => onState("active")}>
          <Play className="size-4" /> Resume
        </DropdownMenuItem>
      )}
      <DropdownMenuItem variant="destructive" onClick={onStop}>
        <X className="size-4" /> Stop
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

// A primary action with a menu of alternatives at its right edge.
const Split = ({
  main,
  menu,
  variant = "default",
  label,
}: {
  main: React.ReactNode;
  menu?: React.ReactNode;
  variant?: "default" | "secondary";
  label: string;
}) => (
  <div className="flex">
    {main}
    {menu && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant={variant}
            className={cn(
              "rounded-l-none px-2",
              variant === "default" ? "border-l border-primary-foreground/20" : "border-l border-background/30",
            )}
            aria-label={label}
          >
            <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
    )}
  </div>
);

// Official marks (jellyfin-ux branding/SVG/icon-transparent.svg; the chevron
// from Plex's 2022 logo), sized like the lucide icons beside them.
const Jellyfin = () => {
  const id = useId();
  return (
    <svg aria-hidden viewBox="0 0 512 512" className="size-4">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="110.25" y1="213.3" x2="496.14" y2="436.09">
          <stop offset="0" stopColor="#AA5CC3" />
          <stop offset="1" stopColor="#00A4DC" />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`}>
        <path d="M256,201.6c-20.4,0-86.2,119.3-76.2,139.4s142.5,19.9,152.4,0S276.5,201.6,256,201.6z" />
        <path d="M256,23.3c-61.6,0-259.8,359.4-229.6,420.1s429.3,60,459.2,0S317.6,23.3,256,23.3z M406.5,390.8c-19.6,39.3-281.1,39.8-300.9,0s110.1-275.3,150.4-275.3S426.1,351.4,406.5,390.8z" />
      </g>
    </svg>
  );
};
const Plex = () => (
  <svg aria-hidden viewBox="-6.4 0 40.7 40.7" className="size-4">
    <polygon fill="#EBAF00" points="0,0 14.2,0 27.9,20.4 14.2,40.7 0,40.7 13.8,20.4" />
  </svg>
);
const PlayIcon = ({ id }: { id: string }) =>
  id === "builtin" ? (
    <Logo aria-hidden className="size-4" />
  ) : id.startsWith("cast:") ? (
    <Cast className="size-4" />
  ) : id === "jellyfin" ? (
    <Jellyfin />
  ) : id === "plex" ? (
    <Plex />
  ) : (
    <Play className="size-4" />
  );

const PlayItem = ({ o }: { o: PlayOption }) =>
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

const enter = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 } } as const;

export const TitlePage = ({
  imdbId,
  seed,
  fromCard,
  snap,
  player,
  customPlayer,
  watch,
  onWatch,
  cast,
  onPlay,
  onClose,
}: Props) => {
  const [, navigate] = useLocation();
  // Latched: a card that mounts later (library loading under a direct load)
  // must not take the shared poster over and hide this one.
  const [shared] = useState(fromCard);
  const [detail, setDetail] = useState<ItemDetail | undefined>(undefined);
  const [cands, setCands] = useState<{ season?: number; data?: Candidates } | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [choosing, setChoosing] = useState(false);
  const [links, setLinks] = useState<PlayLink[] | undefined>(undefined);
  const [files, setFiles] = useState<MediaFile[] | undefined>(undefined);
  const [profile, setProfile] = useState<string | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingShown = useInView(heading, { margin: "-56px 0px 0px 0px" });

  const load = useCallback(() => {
    void api.item(imdbId).then((r) => {
      if (r.ok) setDetail(r.data);
      else toast.error(r.error.message);
    });
    void api.play(imdbId).then((r) => setLinks(r.ok ? r.data : []));
    void api.files(imdbId).then((r) => {
      setFiles(r.ok ? r.data : []);
      if (r.ok && r.data.length) void import("@/player/Player");
    });
  }, [imdbId]);

  useEffect(() => {
    setDetail(undefined);
    setCands(undefined);
    setLinks(undefined);
    setFiles(undefined);
    setProfile(undefined);
    load();
  }, [load]);

  // Dialogs claim Escape first (Radix marks it handled).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const item = detail?.item;
  const kind = item?.kind ?? seed?.kind ?? "movie";
  const title = item?.title ?? seed?.title ?? imdbId;
  const year = item?.year ?? seed?.year;
  const jobs: JobRow[] = (snap?.jobs ?? []).filter((j) => j.imdbId === imdbId);
  const follows: Follow[] = (snap?.follows ?? []).filter((f) => f.imdbId === imdbId);
  const follow = follows.find((f) => f.state !== "done") ?? follows[0];
  const active = jobs.some(isActive);
  const owned = detail?.owned ?? false;
  const chosenProfile = profile ?? detail?.profiles.default;
  const profileLabel = detail?.profiles.options.find((o) => o.id === chosenProfile)?.label ?? chosenProfile;
  // Aired, not on disk, not on its way: what "Download missing" would fetch.
  const missing =
    detail?.seasons
      .flatMap((s) => s.episodes)
      .filter((e) => !e.owned && !e.active && e.aired !== undefined && e.aired <= today()).length ?? 0;
  // Where this user left off; else the movie, or the newest episode on disk
  // (keys sort as S01E02 strings).
  const marks = watch?.rows.filter((r) => r.imdbId === imdbId) ?? [];
  const target =
    files?.find((f) => f.key === watch?.next[imdbId]) ??
    (files ?? []).toSorted((a, b) => b.key.localeCompare(a.key))[0];
  const partway = marks.some((r) => r.key === target?.key && !r.watched && r.position > 0);
  const play = playOptions({
    player,
    customPlayer,
    links: links ?? [],
    devices: cast?.devices ?? [],
    file: target ? { imdbId, key: target.key } : undefined,
    open: (castTo) => target && onPlay(target, castTo),
  });
  const mark = async (key: string, watched: boolean) => {
    const r = await api.watch.report(imdbId, key, { watched });
    if (!r.ok) toast.error(r.error.message);
    onWatch();
  };
  // Every file on disk, or one season's; the daemon picks the keys.
  const markAll = async (watched: boolean, season?: number) => {
    const r = await api.watch.mark(imdbId, { watched, season });
    if (!r.ok) toast.error(r.error.message);
    onWatch();
  };
  const watchedKeys = new Set(marks.filter((r) => r.watched).map((r) => r.key));
  // Unwatched is the offer only once nothing is left to watch.
  const allWatched = (files?.length ?? 0) > 0 && (files ?? []).every((f) => watchedKeys.has(f.key));
  const first = play[0];
  // The button says where only when it isn't ours; the menu names every option.
  const firstLabel = first?.id === "builtin" ? (partway ? "Resume" : "Play") : first?.label;
  const notOut =
    kind === "movie" &&
    follow?.releasableAt !== null &&
    follow?.releasableAt !== undefined &&
    follow.releasableAt > today();

  const add = async (r: Omit<AddRequest, "imdbId">, key = "add") => {
    setBusy(key);
    const res = await api.add({ imdbId, profile: chosenProfile, ...r });
    setBusy(undefined);
    if (!res.ok) return toast.error(res.error.message);
    for (const j of res.data.jobs)
      toast.success(`Downloading ${j.release.title}`, { description: `sent to ${j.client}` });
    for (const s of res.data.skipped)
      toast(s.want === "movie" ? "Not added" : `${s.want} not added`, {
        description: s.reason,
        action:
          /indexers/.test(s.reason) && can("settings:write")
            ? { label: "Indexers", onClick: () => navigate(settingsPath("indexers")) }
            : undefined,
      });
    for (const n of res.data.notes) toast(n);
    setCands(undefined);
    load();
  };

  const showCandidates = async (season?: number) => {
    if (cands && cands.season === season) return setCands(undefined);
    setCands({ season });
    const r = await api.candidates(imdbId, { season });
    if (r.ok) setCands({ season, data: r.data });
    else {
      setCands(undefined);
      toast.error(r.error.message);
    }
  };

  const remove = async () => {
    setConfirmDelete(false);
    const r = await api.deleteTitle(imdbId);
    if (!r.ok) return toast.error(r.error.message);
    toast(`Deleted ${title}`, {
      description: `${r.data.folder ? "folder removed" : "no folder"}${r.data.abandoned ? ` · ${r.data.abandoned} download${r.data.abandoned === 1 ? "" : "s"} stopped` : ""}`,
    });
    load();
  };

  const startAuto = async (scope: string) => {
    setChoosing(false);
    const r = await api.follow({ imdbId, scope });
    if (!r.ok) return toast.error(r.error.message);
    toast.success("Auto-download on", { description: scopeWords(scope) });
  };
  const setAuto = async (state: Follow["state"]) => {
    if (!follow) return;
    const r = await api.setFollow(follow.id, state);
    if (!r.ok) toast.error(r.error.message);
  };
  const stopAuto = async () => {
    if (!follow) return;
    const r = await api.unfollow(follow.id);
    if (!r.ok) toast.error(r.error.message);
    else toast("Auto-download off");
  };

  const profileMenu = (
    <>
      <DropdownMenuLabel>Quality profile</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={chosenProfile} onValueChange={setProfile}>
        {detail?.profiles.options.map((o) => (
          <DropdownMenuRadioItem key={o.id} value={o.id}>
            {o.label}
            {o.id === detail.profiles.default && <span className="ml-auto text-xs text-muted-foreground">default</span>}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
  const secondary = first ? "secondary" : "default";
  const grabLabel = kind === "movie" ? (active ? "Downloading" : "Download") : `Download ${missing} missing`;
  const grab = (kind === "movie" && !owned && !notOut) || (kind === "show" && missing > 0);

  return (
    <>
      <div className="sticky top-0 z-30 border-b bg-background/55 glass">
        <div className="mx-auto flex h-12 max-w-5xl items-center gap-2 px-4 sm:px-6">
          <Button size="sm" variant="ghost" className="-ml-2 gap-1.5 text-muted-foreground" onClick={onClose}>
            <ArrowLeft aria-hidden className="size-4" /> Library
          </Button>
          <m.span
            aria-hidden
            initial={false}
            animate={{ opacity: headingShown ? 0 : 1, y: headingShown ? 4 : 0 }}
            transition={{ duration: 0.2 }}
            className="min-w-0 truncate text-sm font-medium"
          >
            {title}
          </m.span>
        </div>
      </div>

      <main id="main" className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8" tabIndex={-1}>
        <header className="flex gap-5 sm:gap-8">
          <div className="w-32 shrink-0 sm:w-44 md:w-52">
            <Poster
              imdbId={imdbId}
              title={title}
              src={item?.poster ?? seed?.poster}
              pending={!item && !seed}
              layoutId={shared ? posterId(imdbId) : undefined}
              className="shadow-xl shadow-black/20"
            />
          </div>
          <m.div {...enter} transition={{ duration: 0.3, delay: 0.1 }} className="min-w-0 flex-1">
            <h1 ref={heading} className="text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">
              {title} {year && <span className="font-normal text-muted-foreground">({year})</span>}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>{kind === "show" ? "Show" : "Movie"}</span>
              {item?.status && (
                <>
                  <span aria-hidden>·</span>
                  <span>{item.status}</span>
                </>
              )}
              {item?.runtimeMin && (
                <>
                  <span aria-hidden>·</span>
                  <span>{runtime(item.runtimeMin)}</span>
                </>
              )}
              {item?.genres && item.genres.length > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <span>{item.genres.slice(0, 3).join(", ")}</span>
                </>
              )}
            </div>
            {item && <Ratings item={item} className="mt-3" />}
            {item?.overview && (
              <p className="mt-3 hidden max-w-prose text-sm text-muted-foreground sm:line-clamp-5">{item.overview}</p>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2">
              {first && (
                <Split
                  label="Choose a player"
                  main={
                    <Button
                      size="sm"
                      asChild={first.href !== undefined}
                      className={cn(play.length > 1 && "rounded-r-none")}
                      onClick={first.run}
                    >
                      {first.href ? (
                        <a href={first.href} target={first.id === "custom" ? undefined : "_blank"} rel="noreferrer">
                          <Play className="size-4 fill-current" /> {firstLabel}
                          {target && target.key !== "movie" && <span className="opacity-70">{target.key}</span>}
                        </a>
                      ) : (
                        <>
                          <Play className="size-4 fill-current" /> {firstLabel}
                          {target && target.key !== "movie" && <span className="opacity-70">{target.key}</span>}
                        </>
                      )}
                    </Button>
                  }
                  menu={play.length > 1 ? play.map((o) => <PlayItem key={o.id} o={o} />) : undefined}
                />
              )}

              {grab && (
                <Split
                  label="Download options"
                  variant={secondary}
                  main={
                    <Button
                      size="sm"
                      variant={secondary}
                      className="rounded-r-none"
                      disabled={busy !== undefined || (kind === "movie" && active)}
                      onClick={() => void add({})}
                    >
                      {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                      {grabLabel}
                      {!(kind === "movie" && active) && profileLabel && (
                        <span className="opacity-60">· {profileLabel}</span>
                      )}
                    </Button>
                  }
                  menu={
                    <>
                      {profileMenu}
                      {kind === "movie" && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => void showCandidates()}>
                            Choose the release yourself…
                          </DropdownMenuItem>
                        </>
                      )}
                    </>
                  }
                />
              )}

              {kind === "movie" && !follow && !owned && (
                <Button size="sm" variant={notOut ? "default" : "outline"} onClick={() => void startAuto("*")}>
                  <Rss className="size-4" /> Download when available
                </Button>
              )}
              {kind === "show" && !follow && (
                <Button size="sm" variant="outline" onClick={() => setChoosing(true)}>
                  <Rss className="size-4" /> Auto-download…
                </Button>
              )}
              {follow && <AutoChip follow={follow} onState={(s) => void setAuto(s)} onStop={() => void stopAuto()} />}

              {owned && watch && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  aria-pressed={allWatched}
                  onClick={() => void (kind === "movie" ? mark("movie", !allWatched) : markAll(!allWatched))}
                >
                  <Check className="size-4" />{" "}
                  {allWatched ? "Mark unwatched" : kind === "movie" ? "Mark watched" : "Mark all watched"}
                </Button>
              )}
              {kind === "movie" && owned && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    onClick={() => void showCandidates()}
                    aria-pressed={cands !== undefined}
                  >
                    <Repeat className="size-4" /> Replace
                  </Button>
                  {target && (
                    <Button size="sm" variant="ghost" className="text-muted-foreground" asChild>
                      <a href={mediaUrl.file(imdbId, target.key, true)}>
                        <Download className="size-4" /> Download
                        <span className="tabular-nums opacity-60">{gb(target.size)}</span>
                      </a>
                    </Button>
                  )}
                </>
              )}
              {(owned || active) && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 className="size-4" /> Delete
                </Button>
              )}
            </div>
            {links === undefined && owned && (
              <div className="sr-only" aria-live="polite">
                Looking up players
              </div>
            )}
            {notOut && follow && (
              <p className="mt-3 text-sm text-muted-foreground">
                Not out yet — anything listed now would be a cam. Skoop starts looking on {follow.releasableAt}.
              </p>
            )}
          </m.div>
        </header>

        {item?.overview && <p className="mt-5 text-sm text-muted-foreground sm:hidden">{item.overview}</p>}

        <m.div {...enter} transition={{ duration: 0.3, delay: 0.18 }} className="mt-8 space-y-6">
          <AnimatePresence initial={false}>
            {cands && cands.season === undefined && (
              <m.div
                key="cands"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ type: "spring", stiffness: 300, damping: 30 }}
                className="overflow-hidden"
              >
                {cands.data ? (
                  <>
                    <div className="mb-2 text-xs text-muted-foreground">
                      profile {cands.data.profile} · {cands.data.candidates.filter((c) => !c.rejected).length} of{" "}
                      {cands.data.candidates.length} acceptable
                    </div>
                    <CandidateList
                      c={cands.data}
                      busy={busy}
                      onPick={(key) => void add({ release: key, replace: true }, key)}
                    />
                  </>
                ) : (
                  <div className="shimmer h-24 rounded-lg" />
                )}
              </m.div>
            )}
          </AnimatePresence>

          {kind === "show" &&
            (detail ? (
              <Seasons
                imdbId={imdbId}
                seasons={detail.seasons}
                busy={busy}
                onAdd={(r, key) => void add(r, key)}
                onChanged={load}
                marks={marks}
                onMark={(key, watched) => void mark(key, watched)}
                onMarkSeason={(season, watched) => void markAll(watched, season)}
                onPlay={
                  (player ?? "builtin") === "builtin"
                    ? (key) => {
                        const f = files?.find((x) => x.key === key);
                        if (f) onPlay(f);
                      }
                    : undefined
                }
                playable={new Set(files?.map((f) => f.key))}
              />
            ) : (
              <div className="space-y-3">
                {Array.from({ length: 4 }, (_, i) => (
                  <div key={i} className="shimmer h-14 rounded-lg" />
                ))}
              </div>
            ))}
        </m.div>
      </main>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {title}?</DialogTitle>
            <DialogDescription>
              Removes the folder from your library
              {active ? ", stops its downloads and deletes their data" : ""}, and tells your player. Auto-download
              settings stay.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              <Trash2 className="size-4" /> Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AutoDialog
        open={choosing}
        onOpenChange={setChoosing}
        seasons={detail?.seasons.map((s) => s.season) ?? []}
        onPick={(scope) => void startAuto(scope)}
      />
    </>
  );
};
