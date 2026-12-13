import { ChevronDown, Play } from "lucide-react";
import { PlayIcon } from "@/shared/Marks";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { cn } from "@/shared/utils";
import { cap } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { clock } from "@/player/labels";
import { today } from "@/library/model";
import { toast } from "sonner";
import type { WatchView, CastState, PlayLink, AddRequest, AddResult, DownloadRow, ItemDetail } from "@skoop/contract";
import { playPath } from "@/routes";
import { mediaUrl } from "@/api/streams";
import { useLive } from "@/api/status";
import { s00 } from "./AutoDialog";
import type { Pick } from "./ReleasePicker";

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

// Opens the player on what Play now asked for, if it plays while it
// downloads; says so when another client has it. False when nothing opened.
export const openPlayNow = (r: AddResult, imdbId: string, key: string, navigate: (to: string) => void): boolean => {
  const from = playNowSource(r, useLive.getState().snapshot?.downloads ?? [], imdbId, key);
  if (from?.stream) navigate(playPath(imdbId, key));
  else if (from) toast(msg.play_now_elsewhere({ client: cap(from.client) }));
  return from?.stream === true;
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
  const all: PlayOption[] = [
    ...(o.file ? [{ id: "builtin", label: on({ name: msg.skoop() }), run: () => o.open() }] : []),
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

// A primary action with a menu of alternatives at its right edge.
export const Split = ({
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
export const PlayButton = ({ play, partway }: { play: PlayOption[]; partway?: WatchView }) => {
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
