import {
  ArrowLeft,
  Check,
  ChevronDown,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Download,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Rss,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import {
  type AddRequest,
  type AddResult,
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
import { Ratings } from "@/components/Marks";
import { Poster, posterId } from "@/components/Poster";
import { CandidateList, PlayItem, type PlayOption, Seasons } from "@/components/Seasons";
import { settingsPath } from "@/components/settings/Settings";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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
import { cap, gb, isActive, language, lastAired, list, percent, runtime, today, years } from "@/model";
import { asText, audioLabel, channels, clock, codecName, defaultAudio, uniq } from "@/player/labels";
import { AudioMenu, SubtitleTrackMenu } from "@/player/Menus";
import { defaultSub, trackLabel } from "@/player/subtitles";
import type { PlayOpts } from "@/routes";
import type {
  EpisodeView,
  Follow,
  Indexing,
  DownloadRow,
  MediaItem,
  Pending,
  RatingSource,
  Stream,
  SubsSummary,
  WatchView,
  ImdbId,
} from "@skoop/contract/wire";

// What the card or search hit already knew, so the header paints before the detail arrives.
export type Seed = {
  title: string;
  year?: number;
  kind: MediaItem["kind"];
  poster?: string;
  // Where Back goes when the page was reached from somewhere other than the library.
  back?: string;
};
export const seedOf = (t: Seed): Seed => ({
  title: t.title,
  year: t.year,
  kind: t.kind,
  poster: t.poster,
});
// Travels in history.state, which anything on the page can write.
export const asSeed = (s: unknown): Seed | undefined => {
  if (typeof s !== "object" || s === null) return undefined;
  const o: Record<string, unknown> = { ...s };
  return typeof o.title === "string" && (o.kind === "movie" || o.kind === "series")
    ? {
        title: o.title,
        kind: o.kind,
        year: typeof o.year === "number" ? o.year : undefined,
        poster: typeof o.poster === "string" ? o.poster : undefined,
        back: typeof o.back === "string" && o.back.startsWith("/") ? o.back : undefined,
      }
    : undefined;
};
type Props = {
  imdbId: ImdbId;
  seed?: Seed;
  // The library card is already on screen, so the poster can fly from it.
  fromCard?: boolean;
  snap?: Snapshot;
  // The library's subtitle tally for this title, when it is in the library.
  subs?: SubsSummary;
  player?: string;
  customPlayer?: string;
  // Rating sources to show; unset = all.
  ratings?: RatingSource[];
  // Subtitle and audio languages to prefer, ISO 639-1, in order; what the
  // track pickers start on.
  languages: string[];
  audioLanguages: string[];
  watch?: WatchState;
  onWatch: () => void;
  // Cast devices the daemon sees; `onPlay` with one opens the player as its remote.
  cast?: CastState;
  onPlay: (file: MediaFile, o?: PlayOpts) => void;
  onClose: () => void;
};

// What the player will open with; the viewer changes it here before pressing Play.
type Picks = Pick<PlayOpts, "audio" | "sub">;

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
const playOptions = (o: {
  player?: string;
  customPlayer?: string;
  links: PlayLink[];
  devices: CastState["devices"];
  file?: { imdbId: string; key: string };
  // Our players pick up the saved position; servers and the user's app don't.
  partway?: boolean;
  open: (castTo?: string) => void;
}): PlayOption[] => {
  const fileUrl = (f: { imdbId: string; key: string }) =>
    new URL(mediaUrl.file(f.imdbId, f.key), window.location.href).toString();
  const on = o.partway ? msg.resume_on : msg.play_on;
  const all: PlayOption[] = [
    ...(o.file ? [{ id: "builtin", label: on({ name: "Skoop" }), run: () => o.open() }] : []),
    ...(o.file
      ? o.devices.map((d) => ({
          id: `cast:${d.id}`,
          label: on({ name: d.name }),
          run: () => o.open(d.id),
        }))
      : []),
    ...o.links.map((l) => ({
      id: l.player,
      label: msg.play_on({ name: cap(l.player) }),
      href: reachable(l.url),
    })),
    ...(o.file && o.customPlayer?.includes("{url}")
      ? [
          {
            id: "custom",
            label: msg.open_in_your_app(),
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
  if (scope === "*") return msg.scope_any();
  if (scope === "new") return msg.scope_new();
  if (scope === "all") return msg.scope_all();
  const from = scope.match(/^from:S(\d+)$/);
  if (from) return msg.scope_from({ n: Number(from[1]) });
  const one = scope.match(/^S(\d+)$/);
  if (one) return msg.scope_one({ n: Number(one[1]) });
  return scope;
};

// What POST /api/downloads did, as toasts.
export const reportAdd = (r: AddResult, navigate: (to: string) => void) => {
  for (const j of r.downloads)
    toast.success(msg.downloading_release({ title: j.release.title }), {
      description: msg.sent_to({ client: j.client }),
    });
  for (const s of r.skipped)
    toast(s.want === "movie" ? msg.not_added() : msg.key_not_added({ key: s.want }), {
      description: s.reason,
      action:
        /indexers/.test(s.reason) && can("settings:write")
          ? {
              label: msg.indexers(),
              onClick: () => navigate(settingsPath("indexers")),
            }
          : undefined,
    });
  for (const n of r.notes) toast(n);
};

type Choice = { scope: string; title: string; hint: string };

// "What should be grabbed on its own?" — the scopes core supports, in words.
export const AutoDialog = ({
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
      title: msg.auto_new(),
      hint: msg.auto_new_hint(),
    },
    {
      scope: "all",
      title: msg.auto_all(),
      hint: msg.auto_all_hint(),
    },
    ...(season !== undefined
      ? [
          {
            scope: `from:${s00(season)}`,
            title: msg.auto_from({ n: season }),
            hint: msg.auto_from_hint(),
          },
          {
            scope: s00(season),
            title: msg.auto_one({ n: season }),
            hint: msg.auto_one_hint(),
          },
        ]
      : []),
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{msg.auto_download()}</DialogTitle>
          <DialogDescription>{msg.auto_download_description()}</DialogDescription>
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
              {msg.season_for_last_two()}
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
            {msg.cancel()}
          </Button>
          <Button onClick={() => onPick(scope)}>
            <Rss className="size-4" /> {msg.turn_on()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// The ladder release names use (core: vocabulary/parse.ts resolutionOf);
// width counts too, so a scope master reads as 4K.
const resolution = (v: Stream | undefined) => {
  const px = Math.max(v?.height ?? 0, Math.round(((v?.width ?? 0) * 9) / 16));
  return px === 0
    ? undefined
    : px >= 1600
      ? "4K"
      : px >= 1300
        ? "1440p"
        : px >= 1000
          ? "1080p"
          : px >= 700
            ? "720p"
            : "SD";
};
const HDR: Record<NonNullable<Stream["hdr"]>, string> = {
  dv: "Dolby Vision",
  hdr10: "HDR10",
  hlg: "HLG",
};
const bestAudio = (f: MediaFile) => f.audio.toSorted((a, b) => (b.channels ?? 0) - (a.channels ?? 0))[0];

// One format chip: a boxed short word (4K, HDR, CC). The tooltip carries the
// technical reading.
const Chip = ({ tip, children }: { tip: string; children: React.ReactNode }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <li
        aria-label={tip}
        className="inline-flex h-5 items-center rounded-[3px] border border-current/40 px-1.5 text-[10px] font-semibold tracking-wide text-muted-foreground"
      >
        {children}
      </li>
    </TooltipTrigger>
    <TooltipContent side="bottom">{tip}</TooltipContent>
  </Tooltip>
);

// ffprobe names the object-audio layer in the profile ("Dolby TrueHD + Dolby
// Atmos", "DTS-HD MA + DTS:X"); the codec alone does not say.
const audioWord = (a: Stream) => {
  const p = a.profile ?? "";
  if (/atmos/i.test(p)) return "Atmos";
  if (a.codec === "eac3") return "DD+";
  if (a.codec === "ac3") return "DD";
  if (a.codec.startsWith("dts")) return /dts:x/i.test(p) ? "DTS:X" : /hd ma/i.test(p) ? "DTS-HD" : "DTS";
  return codecName(a.codec);
};
const Audio = ({ a }: { a: Stream }) => (
  <Chip tip={asText(audioLabel(a))}>{uniq([audioWord(a), channels(a.channels)]).join(" ")}</Chip>
);

// What the file plays like, as the chips streaming services show.
const Facts = ({ f, subs }: { f: MediaFile; subs: string[] }) => {
  const v = f.video;
  const res = resolution(v);
  const a = bestAudio(f);
  return (
    <ul className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5" aria-label={msg.your_copy()}>
      {v && res && (
        <Chip tip={uniq([v.width && v.height ? `${v.width}×${v.height}` : res, codecName(v.codec)]).join(" · ")}>
          {res === "4K" ? "4K" : res === "SD" ? "SD" : "HD"}
        </Chip>
      )}
      {v?.hdr && <Chip tip={HDR[v.hdr]}>{v.hdr === "dv" ? "Dolby Vision" : "HDR"}</Chip>}
      {a && <Audio a={a} />}
      {subs.length > 0 && <Chip tip={msg.subtitles_list({ list: some(subs, 8) })}>CC</Chip>}
    </ul>
  );
};
const date = (d: string) =>
  new Date(`${d}T00:00`).toLocaleDateString(getLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
// Up to `max` names, then how many more.
const some = (xs: string[], max: number) =>
  xs.length > max ? msg.list_and_more({ list: list(xs.slice(0, max)), count: xs.length - max }) : list(xs);

const Row = ({ label, children }: { label: string; children: React.ReactNode }) =>
  children ? (
    <div className="text-sm leading-snug">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  ) : null;

// A value that opens a menu, drawn as text with a caret so it sits in a
// definition list or a sentence.
const PickTrigger = ({ label, ...rest }: { label: string } & React.ComponentProps<"button">) => (
  <button
    type="button"
    {...rest}
    className="inline-flex max-w-full items-center gap-0.5 rounded-sm text-left underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-ring"
  >
    <span className="truncate">{label}</span>
    <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
  </button>
);
// The audio track Play will start with; a menu only when the file offers a choice.
const AudioPick = ({ file, audio, onPick }: { file: MediaFile; audio: number; onPick: (i: number) => void }) => {
  const label = file.audio[audio] && asText(audioLabel(file.audio[audio]));
  if (!label) return null;
  return file.audio.length > 1 ? (
    <AudioMenu file={file} audioIdx={audio} onPick={onPick} trigger={<PickTrigger label={label} />} />
  ) : (
    <>{label}</>
  );
};
// The subtitle track Play will start with; "Off" is always a choice, so any
// track at all makes it a menu.
const SubPick = ({
  file,
  languages,
  sub,
  onPick,
}: {
  file: MediaFile;
  languages: string[];
  sub: string | undefined;
  onPick: (id: string | undefined) => void;
}) => {
  if (file.subtitles.length === 0) return null;
  const track = file.subtitles.find((s) => s.id === sub);
  return (
    <SubtitleTrackMenu
      file={file}
      languages={languages}
      sub={track?.id}
      onPick={onPick}
      trigger={<PickTrigger label={track ? trackLabel(track, file.subtitles).name : msg.off()} />}
    />
  );
};

// Where the copy on disk stands, in the viewer's words: one line per thing
// the daemon prepares. Only enrichers the daemon runs get a line, so a setup
// without previews is not told it lacks them. Only "Play in the browser" is
// essential; the rest are extras and only count as busy while a row is queued.
type Status = "ready" | "busy" | "off" | "bad";
type Line = {
  label: string;
  status: Status;
  detail: string;
  tip?: string;
  essential?: boolean;
};
const health = (o: {
  item?: MediaItem;
  files: MediaFile[];
  indexing: Indexing[];
  pending: Pending[];
  enrichers: Set<string>;
  wanted: string[];
  subs?: SubsSummary;
}): Line[] => {
  const n = o.files.length;
  const of = (k: number) => (n === 1 ? undefined : msg.k_of_n({ k, n }));
  const queued = (enricher: string) => o.pending.filter((p) => p.enricher === enricher).length;
  const indexed = o.files.filter((f) => f.indexed).length;
  const failed = o.indexing.filter((i) => i.state === "failed");
  const pending = o.indexing.filter((i) => i.state === "pending");
  const ratio = pending.map((p) => p.ratio).find((r) => r !== undefined);
  const previews = o.files.filter((f) => f.trickplay).length;
  const skipped = o.files.filter((f) => f.skips.length > 0).length;
  const kinds = uniq(o.files.flatMap((f) => f.skips.map((s) => s.kind)));
  const tracks = o.files.flatMap((f) => f.subtitles);
  const langs = uniq(tracks.map((t) => language(t.lang) ?? t.title));
  const missing = o.wanted.map(language).filter((l): l is string => l !== undefined && !langs.includes(l));
  const timed = tracks.filter((t) => t.timing).length;
  const gaps = o.item
    ? uniq([
        o.item.poster ? undefined : msg.gap_poster(),
        o.item.overview ? undefined : msg.gap_description(),
        o.item.cast?.length ? undefined : msg.gap_cast(),
      ])
    : [];
  return [
    {
      label: msg.play_in_browser(),
      essential: true,
      ...(failed.length
        ? {
            status: "bad" as const,
            detail:
              failed.length === n
                ? msg.not_prepared_use_another()
                : msg.k_of_n_not_prepared_use_another({ k: failed.length, n }),
            tip: uniq(failed.map((f) => f.error)).join("\n"),
          }
        : indexed === n
          ? { status: "ready" as const, detail: msg.ready() }
          : {
              status: "busy" as const,
              detail: uniq([msg.preparing(), ratio !== undefined ? percent(ratio) : of(indexed)]).join(" · "),
            }),
    },
    ...(o.enrichers.has("trickplay")
      ? [
          {
            label: msg.preview_thumbnails(),
            ...(previews === n
              ? { status: "ready" as const, detail: msg.ready() }
              : queued("trickplay")
                ? {
                    status: "busy" as const,
                    detail: uniq([msg.preparing(), of(previews)]).join(" · "),
                  }
                : {
                    status: "off" as const,
                    detail: uniq([msg.not_prepared(), of(previews)]).join(" · "),
                  }),
          },
        ]
      : []),
    ...(o.enrichers.has("skips")
      ? [
          {
            label: msg.skip_intro_credits(),
            ...(skipped === 0
              ? queued("skips")
                ? { status: "busy" as const, detail: msg.looking() }
                : { status: "off" as const, detail: msg.none_found() }
              : {
                  status: "ready" as const,
                  detail: uniq([
                    kinds.includes("intro") && kinds.includes("credits")
                      ? msg.intro_and_credits()
                      : kinds[0] === "intro"
                        ? msg.intro()
                        : msg.credits(),
                    of(skipped),
                  ]).join(" · "),
                }),
          },
        ]
      : []),
    {
      label: msg.subtitles(),
      ...(langs.length === 0
        ? o.subs?.pending
          ? { status: "busy" as const, detail: msg.looking() }
          : {
              status: "off" as const,
              detail: o.wanted.length ? msg.none_found() : msg.none(),
            }
        : {
            status: o.subs?.pending ? ("busy" as const) : ("ready" as const),
            detail: uniq([
              list(langs),
              o.subs?.pending
                ? missing.length
                  ? msg.looking_for({ list: list(missing) })
                  : msg.looking_for_more()
                : undefined,
              !o.subs?.pending && o.subs?.failed && missing.length
                ? msg.no_langs_found({ list: list(missing) })
                : undefined,
            ]).join(" · "),
          }),
    },
    ...(o.enrichers.has("subtitle_timing") && tracks.length
      ? [
          {
            label: msg.subtitle_timing(),
            ...(timed === tracks.length
              ? {
                  status: "ready" as const,
                  detail: msg.checked_against_dialogue(),
                }
              : {
                  status: queued("subtitle_timing") ? ("busy" as const) : ("off" as const),
                  detail: timed ? msg.k_of_n_checked({ k: timed, n: tracks.length }) : msg.not_checked(),
                }),
          },
        ]
      : []),
    {
      label: msg.details(),
      ...(!o.item
        ? { status: "busy" as const, detail: msg.looking_up() }
        : gaps.length
          ? { status: "off" as const, detail: msg.no_x_yet({ list: list(gaps) }) }
          : {
              status: "ready" as const,
              detail: msg.poster_description_cast(),
            }),
    },
  ];
};

const StatusIcon = ({ s, className }: { s: Status; className?: string }) =>
  s === "ready" ? (
    <CircleCheck className={cn("size-4 shrink-0 text-success", className)} />
  ) : s === "bad" ? (
    <CircleAlert className={cn("size-4 shrink-0 text-destructive", className)} />
  ) : s === "busy" ? (
    <CircleDashed className={cn("size-4 shrink-0 text-muted-foreground", className)} />
  ) : (
    <Circle className={cn("size-4 shrink-0 text-muted-foreground/60", className)} />
  );

const Health = ({ lines }: { lines: Line[] }) => {
  const bad = lines.filter((l) => l.status === "bad").length;
  const busy = lines.filter((l) => l.status === "busy");
  const essential = busy.some((l) => l.essential);
  const overall: Status = bad ? "bad" : essential ? "busy" : "ready";
  const summary = bad
    ? msg.problems({ count: bad })
    : essential
      ? msg.getting_ready_to_play()
      : busy.length
        ? msg.ready_to_play_in_progress({ list: cap(list(busy.map((l) => l.label.toLowerCase()))) })
        : msg.ready_to_play();
  return (
    <details className="group border-t pt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-muted-foreground select-none [&::-webkit-details-marker]:hidden">
        <StatusIcon s={overall} className="size-3.5" />
        <span>{msg.playback_features()}</span>
        <span className="truncate">· {summary}</span>
        <ChevronDown className="ml-auto size-3.5 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="grid gap-x-8 gap-y-3 pt-4 sm:grid-cols-2">
        {lines.map((l) => (
          <li key={l.label} className="flex items-start gap-2.5 text-sm" title={l.tip}>
            <StatusIcon s={l.status} className="mt-0.5" />
            <span className="min-w-0">
              <span className="block">{l.label}</span>
              <span className="block text-xs text-muted-foreground">{l.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
};

// A primary action with a menu of alternatives at its right edge.
const Split = ({
  main,
  menu,
  variant = "default",
  label,
  hint,
}: {
  main: React.ReactNode;
  menu?: React.ReactNode;
  variant?: "default" | "secondary";
  label: string;
  // Short text on the menu half, for when the menu's current choice should show.
  hint?: string;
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
            {hint && <span className="hidden max-w-28 truncate text-xs font-normal opacity-80 sm:inline">{hint}</span>}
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

// Play with the preferred player; the menu at its edge names every other way.
const PlayButton = ({ play, partway }: { play: PlayOption[]; partway?: WatchView }) => {
  const first = play[0];
  if (!first) return null;
  // The button says where only when it isn't ours; the menu names every option.
  const label = first.id === "builtin" ? (partway ? msg.resume() : msg.play()) : first.label;
  return (
    <Split
      label={msg.choose_a_player()}
      main={
        <Button
          size="sm"
          asChild={first.href !== undefined}
          className={cn(play.length > 1 && "rounded-r-none")}
          onClick={first.run}
        >
          {first.href ? (
            <a href={first.href} target={first.id === "custom" ? undefined : "_blank"} rel="noreferrer">
              <Play className="size-4 fill-current" /> {label}
            </a>
          ) : (
            <>
              <Play className="size-4 fill-current" /> {label}
              {partway && first.id === "builtin" && (
                <span className="text-xs font-normal opacity-70">
                  {msg.from_time({ time: clock(partway.position) })}
                </span>
              )}
            </>
          )}
        </Button>
      }
      menu={play.length > 1 ? play.map((o) => <PlayItem key={o.id} o={o} />) : undefined}
    />
  );
};

// The episode to watch next, with everything needed to watch it: still,
// synopsis, the play controls, and what the file on disk is like.
const NextUp = ({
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
  const still = (
    <span className="relative block aspect-video w-full overflow-hidden rounded-lg bg-muted sm:w-64">
      {ep.still ? (
        <img src={ep.still} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="absolute inset-0 grid place-items-center font-mono text-sm text-muted-foreground">
          {ep.key}
        </span>
      )}
      {partway?.duration && (
        <span className="absolute inset-x-0 bottom-0 h-1 bg-white/30">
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
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{msg.next_up()}</div>
          <h2 className="mt-1 text-lg leading-tight font-semibold">
            <span className="font-mono text-sm font-normal text-muted-foreground">{ep.key}</span>{" "}
            {ep.title ?? msg.untitled()}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {ep.aired && <span>{date(ep.aired)}</span>}
            {ep.runtimeMin && <span>{runtime(ep.runtimeMin)}</span>}
            {ep.rating !== undefined && <span>★ {ep.rating.toFixed(1)}</span>}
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
                    <span className="ml-auto tabular-nums text-muted-foreground">{gb(file.size)}</span>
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
            <div>{uniq([file.container.toUpperCase(), gb(file.size) || undefined]).join(" ")}</div>
          </dl>
        </div>
      </div>
    </section>
  );
};

const enter = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
} as const;

export const TitlePage = ({
  imdbId,
  seed,
  fromCard,
  snap,
  subs,
  player,
  customPlayer,
  ratings,
  languages,
  audioLanguages,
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
  // Tracks chosen on this page, for the file they were chosen on.
  const [picked, setPicked] = useState<({ key: string } & Picks) | undefined>(undefined);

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
  const title = item?.title ?? seed?.title ?? "";
  const year = item ? years(item, lastAired(detail)) : seed?.year;
  const downloads: DownloadRow[] = (snap?.downloads ?? []).filter((j) => j.imdbId === imdbId);
  const follows: Follow[] = (snap?.follows ?? []).filter((f) => f.imdbId === imdbId);
  const follow = follows.find((f) => f.state !== "done") ?? follows[0];
  const active = downloads.some(isActive);
  const owned = detail?.owned ?? false;
  const chosenProfile = profile ?? detail?.profiles.default;
  const profileLabel = detail?.profiles.options.find((o) => o.id === chosenProfile)?.label ?? chosenProfile;
  // Aired, not on disk, not on its way: what "Download missing" would fetch.
  const missing =
    detail?.seasons
      .flatMap((s) => s.episodes)
      .filter((e) => !e.owned && !e.active && e.aired !== undefined && e.aired <= today()).length ?? 0;
  // Where this user left off; else the movie, or the first episode on disk
  // (keys sort as S01E02 strings).
  const marks = watch?.rows.filter((r) => r.imdbId === imdbId) ?? [];
  const target =
    files?.find((f) => f.key === watch?.next[imdbId]) ??
    (files ?? []).toSorted((a, b) => a.key.localeCompare(b.key))[0];
  const partway = marks.find((r) => r.key === target?.key && !r.watched && r.position > 0);
  const chosen: Picks = picked && picked.key === target?.key ? { audio: picked.audio, sub: picked.sub } : {};
  const picks = target
    ? {
        audio: chosen.audio ?? defaultAudio(target, audioLanguages),
        sub: chosen.sub === undefined ? defaultSub(target, languages) : (chosen.sub ?? undefined),
      }
    : undefined;
  const pick = (p: Picks) => target && setPicked({ key: target.key, ...chosen, ...p });
  const play = playOptions({
    player,
    customPlayer,
    links: links ?? [],
    devices: cast?.devices ?? [],
    file: target ? { imdbId, key: target.key } : undefined,
    partway: partway !== undefined,
    open: (castTo) => target && onPlay(target, { on: castTo, ...chosen }),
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
  // Series play from the Next up card; the header keeps Play only when there
  // is no file to build that card from.
  const nextEp =
    kind === "series" && target
      ? detail?.seasons.flatMap((s) => s.episodes).find((e) => e.key === target.key)
      : undefined;
  const episodePlay = (key: string): PlayOption[] => {
    const f = files?.find((x) => x.key === key);
    return f
      ? playOptions({
          player,
          customPlayer,
          links: [],
          devices: cast?.devices ?? [],
          file: { imdbId, key },
          partway: marks.some((r) => r.key === key && !r.watched && r.position > 0),
          open: (castTo) => onPlay(f, { on: castTo }),
        })
      : [];
  };
  const removeEpisode = async (key: string) => {
    const r = await api.deleteEpisode(imdbId, key);
    if (r.ok) toast(msg.deleted({ name: key }), { description: msg.files_count({ count: r.data.removed.length }) });
    else toast.error(r.error.message);
    load();
  };
  const notOut =
    kind === "movie" &&
    follow?.releasableAt !== null &&
    follow?.releasableAt !== undefined &&
    follow.releasableAt > today();

  const add = async (r: Omit<AddRequest, "imdbId">, key = "add") => {
    setBusy(key);
    const res = await api.add({ imdbId, quality: chosenProfile, ...r });
    setBusy(undefined);
    if (!res.ok) return toast.error(res.error.message);
    reportAdd(res.data, navigate);
    setCands(undefined);
    load();
  };

  const fetchCandidates = async (season?: number) => {
    setCands({ season });
    const r = await api.candidates(imdbId, { season, quality: chosenProfile });
    if (r.ok) setCands({ season, data: r.data });
    else {
      setCands(undefined);
      toast.error(r.error.message);
    }
  };
  const showCandidates = (season?: number) =>
    cands && cands.season === season ? setCands(undefined) : fetchCandidates(season);
  // An open list follows the profile menu.
  useEffect(() => {
    if (cands) void fetchCandidates(cands.season);
  }, [chosenProfile]);
  // A movie not yet in the library has nothing else to show, and whether
  // anything fits is the question the page exists to answer.
  useEffect(() => {
    if (detail && kind === "movie" && !owned && !notOut && !active) void fetchCandidates();
  }, [detail !== undefined, owned]);

  const remove = async () => {
    setConfirmDelete(false);
    const r = await api.deleteTitle(imdbId);
    if (!r.ok) return toast.error(r.error.message);
    toast(msg.deleted({ name: title }), {
      description: uniq([
        r.data.folder ? msg.folder_removed() : msg.no_folder(),
        r.data.abandoned ? msg.downloads_stopped({ count: r.data.abandoned }) : undefined,
      ]).join(" · "),
    });
    load();
  };

  const startAuto = async (scope: string) => {
    setChoosing(false);
    const r = await api.follow({ imdbId, scope });
    if (!r.ok) return toast.error(r.error.message);
    toast.success(msg.auto_download_on(), { description: cap(scopeWords(scope)) });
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
    else toast(msg.auto_download_off());
  };

  // Picking a quality keeps the menu open: the download is the next click.
  const profileMenu = (
    <>
      <DropdownMenuLabel>{msg.quality_profile()}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={chosenProfile} onValueChange={setProfile}>
        {detail?.profiles.options.map((o) => (
          <DropdownMenuRadioItem key={o.id} value={o.id} onSelect={(e) => e.preventDefault()}>
            {o.label}
            {o.id === detail.profiles.default && (
              <span className="ml-auto text-xs text-muted-foreground">{msg.default_profile()}</span>
            )}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
  const secondary = first ? "secondary" : "default";
  const grabLabel = kind === "movie" ? (active ? msg.downloading() : msg.download()) : msg.download_missing();
  const grab = (kind === "movie" && !owned && !notOut) || (kind === "series" && missing > 0);
  // The list has come back and nothing in it passes the profile.
  const noFit = cands?.data !== undefined && cands.data.candidates.every((c) => c.rejected);
  // Everything that is not playing or fetching lives behind ⋯.
  const canWatched = owned && watch !== undefined;
  const canReplace = kind === "movie" && owned;
  const canAuto = !follow && (kind === "series" || (!owned && !notOut));
  const canDelete = owned || active;
  const hasMore = canWatched || canReplace || canAuto || follow !== undefined || canDelete;
  const subLangs = target ? uniq(target.subtitles.map((s) => language(s.lang) ?? s.title)) : [];
  // The first day it was out anywhere.
  const released = [item?.released?.theatrical, item?.released?.digital, item?.released?.physical]
    .filter((d): d is string => d !== undefined)
    .toSorted()[0];
  const lines =
    owned && files?.length
      ? health({
          item,
          files,
          indexing: (snap?.indexing ?? []).filter((i) => i.imdbId === imdbId),
          pending: (snap?.pending ?? []).filter((p) => p.imdbId === imdbId),
          enrichers: new Set(snap?.enrichers ?? []),
          wanted: snap?.languages ?? [],
          subs,
        })
      : undefined;

  return (
    <>
      <main id="main" className="mx-auto max-w-5xl px-4 pb-16 pt-3 sm:px-6 sm:pt-4" tabIndex={-1}>
        <Button size="sm" variant="ghost" className="-ml-2 gap-1.5 text-muted-foreground" onClick={onClose}>
          <ArrowLeft aria-hidden className="size-4" /> {seed?.back ? msg.add() : msg.library()}
        </Button>

        <div className="mt-4 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-5 gap-y-8 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-x-8 md:grid-cols-[13rem_minmax(0,1fr)] md:grid-rows-[auto_1fr]">
          <div>
            <Poster
              imdbId={imdbId}
              title={title}
              src={item?.poster ?? seed?.poster}
              pending={!item && !seed}
              layoutId={shared ? posterId(imdbId) : undefined}
              className="shadow-xl shadow-black/20"
            />
          </div>
          <div className="contents min-w-0 md:block md:col-start-2 md:row-span-2">
            <m.div {...enter} transition={{ duration: 0.3, delay: 0.1 }} className="min-w-0">
              <h1 className="text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">
                {title} {year && <span className="font-normal text-muted-foreground">({year})</span>}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span>{kind === "series" ? msg.series() : msg.movie()}</span>
                {item?.runtimeMin && (
                  <>
                    <span aria-hidden>·</span>
                    <span>{runtime(item.runtimeMin)}</span>
                  </>
                )}
                {item?.genres && item.genres.length > 0 && (
                  <>
                    <span aria-hidden>·</span>
                    <span>{list(item.genres)}</span>
                  </>
                )}
              </div>
              {item && <Ratings item={item} show={ratings} className="mt-3" />}

              <div className="mt-5 flex flex-wrap items-center gap-2">
                {!nextEp && <PlayButton play={play} partway={partway} />}
                {!nextEp && partway && first?.id === "builtin" && target && (
                  <Button size="sm" variant="ghost" onClick={() => onPlay(target, { at: 0, ...chosen })}>
                    <RotateCcw className="size-4" /> {msg.from_the_beginning()}
                  </Button>
                )}

                {grab && (
                  <Split
                    label={msg.quality_profile()}
                    hint={profileLabel}
                    variant={secondary}
                    main={
                      <Button
                        size="sm"
                        variant={secondary}
                        className="rounded-r-none"
                        disabled={busy !== undefined || (kind === "movie" && (active || noFit))}
                        onClick={() => void add({})}
                      >
                        {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                        {grabLabel}
                      </Button>
                    }
                    menu={
                      <>
                        {profileMenu}
                        {kind === "movie" && !cands && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => void showCandidates()}>
                              {msg.choose_release_yourself()}
                            </DropdownMenuItem>
                          </>
                        )}
                      </>
                    }
                  />
                )}

                {kind === "movie" && !follow && !owned && notOut && (
                  <Button size="sm" variant={first ? "secondary" : "default"} onClick={() => void startAuto("*")}>
                    <Rss className="size-4" /> {msg.download_when_available()}
                  </Button>
                )}

                {hasMore && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon-sm" variant="outline" aria-label={msg.more_actions()}>
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="min-w-56">
                      {canWatched && (
                        <DropdownMenuItem
                          onClick={() => void (kind === "movie" ? mark("movie", !allWatched) : markAll(!allWatched))}
                        >
                          <Check className="size-4" />
                          {allWatched
                            ? msg.mark_unwatched()
                            : kind === "movie"
                              ? msg.mark_watched()
                              : msg.mark_all_watched()}
                        </DropdownMenuItem>
                      )}
                      {canReplace && (
                        <DropdownMenuItem onClick={() => void showCandidates()}>
                          <Repeat className="size-4" /> {msg.replace_with_another_release()}
                        </DropdownMenuItem>
                      )}
                      {canReplace && target && (
                        <DropdownMenuItem asChild>
                          <a href={mediaUrl.file(imdbId, target.key, { download: true })}>
                            <Download className="size-4" /> {msg.download_file()}
                            <span className="ml-auto tabular-nums text-muted-foreground">{gb(target.size)}</span>
                          </a>
                        </DropdownMenuItem>
                      )}
                      {(canWatched || canReplace) && (canAuto || follow || canDelete) && <DropdownMenuSeparator />}
                      {canAuto && kind === "series" && (
                        <DropdownMenuItem onClick={() => setChoosing(true)}>
                          <Rss className="size-4" /> {msg.auto_download_ellipsis()}
                        </DropdownMenuItem>
                      )}
                      {canAuto && kind === "movie" && (
                        <DropdownMenuItem onClick={() => void startAuto("*")}>
                          <Rss className="size-4" /> {msg.download_when_better()}
                        </DropdownMenuItem>
                      )}
                      {follow &&
                        (follow.state === "active" ? (
                          <DropdownMenuItem onClick={() => void setAuto("paused")}>
                            <Pause className="size-4" /> {msg.pause_auto_download()}
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onClick={() => void setAuto("active")}>
                            <Play className="size-4" /> {msg.resume_auto_download()}
                          </DropdownMenuItem>
                        ))}
                      {follow && (
                        <DropdownMenuItem onClick={() => void stopAuto()}>
                          <X className="size-4" /> {msg.stop_auto_download()}
                        </DropdownMenuItem>
                      )}
                      {canDelete && (
                        <>
                          {(canWatched || canReplace || canAuto || follow) && <DropdownMenuSeparator />}
                          <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                            <Trash2 className="size-4" /> {msg.delete_from_library()}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
              {links === undefined && owned && (
                <div className="sr-only" aria-live="polite">
                  {msg.looking_up_players()}
                </div>
              )}
              {follow && (
                <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
                  {follow.state === "active" ? (
                    <Rss className="size-3.5 text-success" />
                  ) : (
                    <Pause className="size-3.5" />
                  )}
                  {follow.state === "active"
                    ? msg.auto_downloading({ scope: scopeWords(follow.scope) })
                    : follow.state === "paused"
                      ? msg.auto_download_paused({ scope: scopeWords(follow.scope) })
                      : msg.auto_download_finished()}
                </p>
              )}
              {notOut && follow && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {msg.not_out_yet({ date: follow.releasableAt ? date(follow.releasableAt) : "" })}
                </p>
              )}
              {kind === "movie" && target && <Facts f={target} subs={subLangs} />}
            </m.div>

            <div className="col-span-2 md:mt-8">
              <m.div {...enter} transition={{ duration: 0.3, delay: 0.18 }} className="space-y-6">
                {nextEp && target && picks && (
                  <NextUp
                    imdbId={imdbId}
                    ep={nextEp}
                    file={target}
                    play={play}
                    mark={marks.find((r) => r.key === target.key)}
                    languages={languages}
                    picks={picks}
                    onPick={pick}
                    onRestart={() => onPlay(target, { at: 0, ...chosen })}
                    onMark={watch ? (w) => void mark(target.key, w) : undefined}
                    onDelete={() => void removeEpisode(target.key)}
                  />
                )}
                {item ? (
                  (item.tagline || item.overview) && (
                    <div className="max-w-prose space-y-2">
                      {item.tagline && <p className="text-base font-medium">{item.tagline}</p>}
                      {item.overview && (
                        <p className="text-[15px] leading-relaxed text-foreground/85">{item.overview}</p>
                      )}
                    </div>
                  )
                ) : (
                  <div className="shimmer h-20 rounded-lg" />
                )}
                {kind === "movie" && (
                  <AnimatePresence initial={false}>
                    {cands && cands.season === undefined && (
                      <m.div
                        key="cands"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{
                          type: "spring",
                          stiffness: 300,
                          damping: 30,
                        }}
                        className="overflow-hidden"
                      >
                        {cands.data ? (
                          <>
                            {cands.data.candidates.length > 0 && (
                              <div className="mb-2 text-xs text-muted-foreground">
                                {profileLabel} ·{" "}
                                {msg.k_of_n_acceptable({
                                  k: cands.data.candidates.filter((c) => !c.rejected).length,
                                  n: cands.data.candidates.length,
                                })}
                              </div>
                            )}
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
                )}
              </m.div>

              {kind === "series" && (
                <m.div {...enter} transition={{ duration: 0.3, delay: 0.22 }} className="mt-8">
                  {detail ? (
                    <Seasons
                      imdbId={imdbId}
                      seasons={detail.seasons}
                      busy={busy}
                      onAdd={(r, key) => void add(r, key)}
                      onChanged={load}
                      marks={marks}
                      onMark={(key, watched) => void mark(key, watched)}
                      onMarkSeason={(season, watched) => void markAll(watched, season)}
                      players={episodePlay}
                      next={nextEp?.key}
                    />
                  ) : (
                    <div className="space-y-3">
                      {Array.from({ length: 4 }, (_, i) => (
                        <div key={i} className="shimmer h-14 rounded-lg" />
                      ))}
                    </div>
                  )}
                </m.div>
              )}

              {lines && (
                <m.div {...enter} transition={{ duration: 0.3, delay: 0.26 }} className="mt-10">
                  <Health lines={lines} />
                </m.div>
              )}
            </div>
          </div>

          <m.dl
            {...enter}
            transition={{ duration: 0.3, delay: 0.18 }}
            className="col-span-2 grid grid-cols-2 gap-4 sm:grid-cols-3 md:col-span-1 md:col-start-1 md:grid-cols-1 md:gap-3"
          >
            <Row label={msg.cast()}>{item?.cast && some(item.cast, 6)}</Row>
            <Row label={msg.language()}>{language(item?.language)}</Row>
            {kind === "movie" && <Row label={msg.released()}>{released && date(released)}</Row>}
            {kind === "movie" && target && picks && (
              <>
                {target.audio.length > 0 && (
                  <Row label={msg.audio()}>
                    <AudioPick file={target} audio={picks.audio} onPick={(audio) => pick({ audio })} />
                  </Row>
                )}
                {target.subtitles.length > 0 && (
                  <Row label={msg.subtitles()}>
                    <SubPick
                      file={target}
                      languages={languages}
                      sub={picks.sub}
                      onPick={(sub) => pick({ sub: sub ?? null })}
                    />
                  </Row>
                )}
                <Row label={msg.file()}>
                  {uniq([target.container.toUpperCase(), gb(target.size) || undefined]).join(" · ")}
                </Row>
              </>
            )}
          </m.dl>
        </div>
      </main>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{msg.delete_title_q({ title })}</DialogTitle>
            <DialogDescription>{active ? msg.delete_description_active() : msg.delete_description()}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              {msg.cancel()}
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              <Trash2 className="size-4" /> {msg.delete()}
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
