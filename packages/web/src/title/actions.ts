import type { Follow, MediaItem } from "@skoop/contract";

export type HeroFacts = {
  kind: MediaItem["kind"];
  owned: boolean;
  // Asked for, and no download yet.
  starting: boolean;
  active: boolean;
  stalled: boolean;
  // Aired episodes neither on disk nor on their way.
  missing: number;
  notOut: boolean;
  // Whether the daemon plays a download while it arrives.
  streams: boolean;
  // The preferred way to play what is here, and how many ways there are.
  first?: string;
  ways: number;
  partway: boolean;
  // A file on disk the title opens on.
  file: boolean;
  follow?: Follow["state"];
  // Unset until the user's marks have loaded.
  watched?: boolean;
  canDownload: boolean;
  canFollow: boolean;
};

export type Primary = "play" | "starting" | "downloading" | "waiting" | "play-now" | "add" | "notify";
export type Secondary = "follow" | "following" | "watched" | "mark-watched" | "add";
export type Lead = "players" | "restart" | "missing" | "choose" | "file";

// One crimson button that says what happens: play what is here, else wait
// for it, else play it while it downloads, else fetch it. The rare things go
// in the menu's lead: other players, starting over, fetching what the buttons do not.
export const heroActions = (f: HeroFacts): { primary?: Primary; secondary?: Secondary; lead: Lead[] } => {
  const grab =
    f.canDownload &&
    !f.starting &&
    ((f.kind === "movie" && !f.owned && !f.notOut) || (f.kind === "series" && f.missing > 0));
  const playsNow = grab && f.streams && !f.first && !f.active;
  const addFirst = grab && !f.first && !f.active && !playsNow;
  const primary: Primary | undefined = f.first
    ? "play"
    : f.starting
      ? "starting"
      : f.active
        ? f.stalled
          ? "waiting"
          : "downloading"
        : playsNow
          ? "play-now"
          : addFirst
            ? "add"
            : f.notOut && !f.follow && f.canFollow
              ? "notify"
              : undefined;
  const secondary: Secondary | undefined =
    f.kind === "series" && f.canFollow
      ? f.follow === "active"
        ? "following"
        : "follow"
      : f.kind === "movie" && f.owned && f.watched !== undefined
        ? f.watched
          ? "watched"
          : "mark-watched"
        : f.kind === "movie" && playsNow
          ? "add"
          : undefined;
  const lead: Lead[] = [
    ...(f.ways > 1 ? ["players" as const] : []),
    ...(f.partway && f.first === "builtin" ? ["restart" as const] : []),
    ...(f.kind === "series" && grab && !addFirst ? ["missing" as const] : []),
    ...(f.kind === "movie" && grab ? ["choose" as const] : []),
    ...(f.kind === "movie" && f.file ? ["file" as const] : []),
  ];
  return { primary, secondary, lead };
};
