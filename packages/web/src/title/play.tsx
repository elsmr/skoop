import { Check, Download, List as ListIcon, Play, Plus, RotateCcw, Rss } from "lucide-react";
import { Fragment } from "react";
import { PlayIcon } from "@/shared/Marks";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SplitButton,
  SplitButtonTrigger,
  cn,
} from "@skoop/ui";
import { cap, percent, runtime, shortKey, size } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { stalledWords } from "@/library/card";
import { today } from "@/library/model";
import type { CastState, PlayLink, AddRequest, DownloadRow, ItemDetail, MediaItem } from "@skoop/contract";
import { mediaUrl } from "@/api/streams";
import { s00 } from "./AutoDialog";
import type { Pick } from "./ReleasePicker";
import type { heroActions, Lead } from "./actions";
import { MoreMenu } from "./MoreMenu";

// Play now: the movie, or the picked episode, else a series' first aired
// episode not on disk (in the picked season). That episode is asked for; the
// daemon fetches its season's pack instead when it would anyway, and the
// player reads the episode's pieces first. A picked pack is asked for as is.
export const playNow = (d: ItemDetail, pick?: Pick): { request: AddRequest; key: string } => {
  const request = {
    imdbId: d.item.imdbId,
    stream: true,
    ...(pick && { release: pick.release, replace: true, quality: pick.quality, force: pick.force }),
  };
  if (d.item.kind === "movie") return { request, key: "movie" };
  if (pick?.season !== undefined && pick.episode !== undefined)
    return {
      request: { ...request, seasons: [pick.season], episode: pick.episode },
      key: `${s00(pick.season)}E${String(pick.episode).padStart(2, "0")}`,
    };
  const episodes = d.seasons
    .filter((s) => (pick?.season === undefined ? s.season > 0 : s.season === pick.season))
    .flatMap((s) => s.episodes);
  const e = episodes.find((x) => !x.owned && x.aired !== undefined && x.aired <= today()) ?? episodes[0];
  const season = e?.season ?? pick?.season ?? 1;
  const episode = pick ? undefined : (e?.episode ?? 1);
  return { request: { ...request, seasons: [season], episode }, key: e?.key ?? `${s00(season)}E01` };
};

// Whether a download of the title brings the file `key` names: the movie, the
// episode, or a pack of its season or of the whole show.
export const brings = (j: { imdbId: string; episodeKey: string | null }, imdbId: string, key: string) =>
  j.imdbId === imdbId && (j.episodeKey === null || j.episodeKey === key || key.startsWith(`${j.episodeKey}E`));

// The download Play now's file comes from: one it added (the daemon sends a
// stream only to a client that plays it while it arrives), else one already
// under way, which may be in a client that plays it only once it is done.
type Source = { imdbId: string; episodeKey: string | null; client: string; stream?: boolean };
export const playNowSource = (
  r: { downloads: Source[] },
  rows: (Source & { state: DownloadRow["state"] })[],
  imdbId: string,
  key: string,
): Source | undefined => {
  const added = r.downloads.find((j) => brings(j, imdbId, key));
  return added ? { ...added, stream: true } : rows.find((j) => j.state === "downloading" && brings(j, imdbId, key));
};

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
export const playOptions = (o: {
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
  const custom = o.file && o.customPlayer?.includes("{url}") ? o.customPlayer : undefined;
  // Skoop is worth naming only beside another player.
  const alone = o.devices.length + o.links.length === 0 && !custom;
  const here = o.partway ? msg.resume() : msg.play();
  const all: PlayOption[] = [
    ...(o.file ? [{ id: "builtin", label: alone ? here : on({ name: msg.skoop() }), run: () => o.open() }] : []),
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
    ...(o.file && custom
      ? [
          {
            id: "custom",
            label: msg.open_in_your_app(),
            href: custom.replace("{url}", encodeURIComponent(fileUrl(o.file))),
          },
        ]
      : []),
  ];
  const pref = o.player ?? "builtin";
  return all.toSorted((a, b) => Number(b.id === pref) - Number(a.id === pref));
};

// How far along a button's subject is, behind its label: the part done, or the `rest` still to go.
const FILLED = "isolate overflow-hidden";
const Fill = ({ value, rest, className }: { value: number; rest?: boolean; className: string }) => (
  <span
    aria-hidden
    className={cn(
      "absolute inset-y-0 -z-(--z-raised) transition-[width] duration-(--duration-slow)",
      rest ? "right-0" : "left-0",
      className,
    )}
    style={{ width: `${Math.min(Math.max(rest ? 1 - value : value, 0), 1) * 100}%` }}
  />
);

// The hero's buttons and the lead of its ⋯ menu, as `heroActions` decided them.
export const HeroActions = ({
  actions: { primary, secondary, lead },
  kind,
  play,
  partway,
  download,
  next,
  busy,
  ready,
  profiles,
  profile,
  onProfile,
  file,
  active,
  on,
  more,
}: {
  actions: ReturnType<typeof heroActions>;
  kind: MediaItem["kind"];
  play: PlayOption[];
  // Where the user left off in what the play button opens.
  partway?: { position: number; duration: number | null };
  // How far the title's downloads are, and why they are not moving.
  download?: { ratio: number; hold?: "drive" | "metadata" | "paused" | "stalled" };
  // The episode the play button opens.
  next?: string;
  busy?: string;
  ready: boolean;
  profiles?: ItemDetail["profiles"];
  profile?: string;
  onProfile: (id: string) => void;
  file?: { href: string; size: number };
  active: boolean;
  on: {
    add: () => void;
    playNow: () => void;
    notify: () => void;
    follow: () => void;
    unfollow: () => void;
    watched: () => void;
    restart: () => void;
    choose: () => void;
    downloads: () => void;
  };
  more: Omit<React.ComponentProps<typeof MoreMenu>, "lead">;
}) => {
  const first = play[0];
  const lg = "px-5 text-body";
  // Only our own players pick up the saved position.
  const resumes = first && !first.href && partway;
  const secondsLeft = resumes && resumes.duration ? resumes.duration - resumes.position : 0;
  // Picking a quality keeps the menu open: the download is the next click.
  const profileMenu = (
    <>
      <DropdownMenuLabel>{msg.quality_profile()}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={profile} onValueChange={onProfile}>
        {profiles?.options.map((o) => (
          <DropdownMenuRadioItem key={o.id} value={o.id} onSelect={(e) => e.preventDefault()}>
            {o.label}
            {o.id === profiles.default && (
              <span className="ml-auto text-meta text-muted-foreground">{msg.default_profile()}</span>
            )}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
  const addButton = (variant: "default" | "secondary") => (
    <SplitButton>
      <Button
        size="lg"
        variant={variant}
        className={lg}
        disabled={busy !== undefined || !ready}
        loading={busy === "add"}
        icon={<Plus />}
        onClick={on.add}
      >
        {kind === "movie" ? msg.title_add_to_library() : msg.download_missing()}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SplitButtonTrigger
            size="lg"
            variant={variant}
            label={msg.quality_profile()}
            hint={profiles?.options.find((o) => o.id === profile)?.label ?? profile}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {profileMenu}
        </DropdownMenuContent>
      </DropdownMenu>
    </SplitButton>
  );
  const items: Record<Lead, React.ReactNode> = {
    players: (
      <Fragment key="players">
        {play.slice(1).map((o) => (
          <PlayItem key={o.id} o={o} />
        ))}
      </Fragment>
    ),
    restart: (
      <DropdownMenuItem key="restart" onClick={on.restart}>
        <RotateCcw className="size-4" /> {msg.from_the_beginning()}
      </DropdownMenuItem>
    ),
    missing: (
      <Fragment key="missing">
        <DropdownMenuItem disabled={busy !== undefined} onClick={on.add}>
          <Download className="size-4" /> {msg.download_missing()}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {profileMenu}
      </Fragment>
    ),
    choose: (
      <DropdownMenuItem key="choose" disabled={active} onClick={on.choose}>
        <ListIcon className="size-4" /> {msg.choose_release()}
      </DropdownMenuItem>
    ),
    file: file && (
      <DropdownMenuItem key="file" asChild>
        <a href={file.href}>
          <Download className="size-4" /> {msg.download_file()}
          <span className="ml-auto tabular-nums text-muted-foreground">{size(file.size)}</span>
        </a>
      </DropdownMenuItem>
    ),
  };
  return (
    <>
      {primary === "play" && first ? (
        <Button
          size="lg"
          asChild={first.href !== undefined}
          className={cn(lg, FILLED, "max-sm:w-full")}
          onClick={first.href ? undefined : first.run}
        >
          {first.href ? (
            <a href={first.href} target={first.id === "custom" ? undefined : "_blank"} rel="noreferrer">
              <Play className="size-4 fill-current" /> {first.label}
            </a>
          ) : (
            <>
              <Play className="size-4 fill-current" />
              {first.id !== "builtin" || partway
                ? first.label
                : next
                  ? msg.title_play_key({ key: shortKey(next) })
                  : msg.play()}
              {secondsLeft > 60 && (
                <span className="font-normal">
                  {msg.title_left({ time: runtime(Math.round(secondsLeft / 60)) ?? "" })}
                </span>
              )}
              {resumes && resumes.duration && (
                <Fill value={resumes.position / resumes.duration} className="bg-scrim/35" rest />
              )}
            </>
          )}
        </Button>
      ) : primary === "starting" ? (
        <Button size="lg" loading className={cn(lg, "max-sm:w-full")}>
          {msg.state_starting()}
        </Button>
      ) : primary === "downloading" || primary === "waiting" ? (
        <Button size="lg" variant="secondary" className={cn(lg, FILLED, "max-sm:w-full")} onClick={on.downloads}>
          {download?.hold === "drive"
            ? msg.drive_gone()
            : primary === "waiting"
              ? stalledWords()
              : download?.hold === "paused"
                ? msg.paused()
                : msg.downloading()}
          {download && download.hold !== "metadata" && (
            <>
              <span className="font-normal tabular-nums">{percent(download.ratio)}</span>
              <Fill value={download.ratio} className="bg-foreground/15" />
            </>
          )}
        </Button>
      ) : primary === "play-now" ? (
        <Button
          size="lg"
          className={cn(lg, "max-sm:w-full")}
          disabled={busy !== undefined || !ready}
          loading={busy === "play"}
          icon={<Play className="fill-current" />}
          onClick={on.playNow}
        >
          {msg.play_now()}
        </Button>
      ) : primary === "add" ? (
        addButton("default")
      ) : primary === "notify" ? (
        <Button size="lg" className={lg} icon={<Rss />} onClick={on.notify}>
          {msg.download_when_available()}
        </Button>
      ) : undefined}
      {secondary === "follow" || secondary === "following" ? (
        <Button
          size="lg"
          variant="secondary"
          className={lg}
          icon={secondary === "following" ? <Check /> : <Plus />}
          onClick={secondary === "following" ? on.unfollow : on.follow}
        >
          {secondary === "following" ? msg.title_following() : msg.title_follow()}
        </Button>
      ) : secondary === "watched" || secondary === "mark-watched" ? (
        <Button
          size="lg"
          variant="secondary"
          className={lg}
          icon={secondary === "watched" ? <Check /> : undefined}
          onClick={on.watched}
        >
          {secondary === "watched" ? msg.state_watched() : msg.mark_watched()}
        </Button>
      ) : secondary === "add" ? (
        addButton("secondary")
      ) : undefined}
      <MoreMenu lead={lead.length > 0 ? lead.map((l) => items[l]) : undefined} {...more} />
    </>
  );
};
