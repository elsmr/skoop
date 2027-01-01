// What a provider, client, player or enricher implements for the pipeline
// to use it. Adapters are the built-in implementations.
import type { Check, Episode, ImdbId, Keyframes, Kind, MediaInfo, MediaItem, Release, Swarm, Torrent } from "./domain";
import type { RA } from "@skoop/std/result";

// `install` returns what it wrote or configured, for display. `status`
// reports whether the client is pointed at us and, when a script is
// involved, whether the client's user can actually run it.
export type Hook = {
  install(): RA<string[]>;
  uninstall(): RA<void>;
  status(): RA<{ installed: boolean; detail: string; problem?: string }>;
};

// Merged view over all configured `Metadata` providers, cached in `items`.
export type MetadataService = {
  search(query: string, kind?: Kind): RA<MediaItem[]>;
  // `kind` when the caller knows it; otherwise the service works it out.
  get(imdbId: ImdbId, kind?: Kind): RA<MediaItem | undefined>;
  // Bypasses the items cache: status and release dates move.
  fresh(imdbId: ImdbId, kind?: Kind): RA<MediaItem | undefined>;
  episodes(imdbId: ImdbId): RA<Episode[]>;
};

export type Metadata = {
  name: string;
  kinds: Kind[];
  search(query: string, kind?: Kind): RA<MediaItem[]>;
  // An IMDb id alone does not say which; providers whose lookups are typed need it.
  get(imdbId: ImdbId, kind: Kind): RA<MediaItem | undefined>;
  episodes(imdbId: ImdbId): RA<Episode[]>;
  test(): Promise<Check>;
};

export type Indexer = {
  name: string;
  search(query: string, kind: Kind): RA<Release[]>;
  test(): Promise<Check>;
};

// A file inside a torrent, readable before the torrent completes. While it is
// open the pieces after the last read come first; a read resolves once its
// bytes are on disk, so one waiting on a piece no peer has waits until `close`.
export type TorrentReader = {
  size: number;
  read(offset: number, length: number): RA<Uint8Array>;
  close(): Promise<void>;
};

export type Downloader = {
  name: string;
  // `dir` instead of the client's own download dir; only builtin is told one.
  add(release: Release, opts: { seedRatio: number; dir?: string }): RA<string>;
  list(): RA<Torrent[]>;
  remove(clientId: string, deleteData: boolean): RA<void>;
  // Absent where the process cannot reach the client's transfer state (the CLI's half of builtin).
  pause?(clientId: string, paused: boolean): RA<void>;
  // Peers and trackers, for one torrent's detail view.
  swarm?(clientId: string): RA<Swarm>;
  // Asks the trackers and the DHT for peers now, outside their schedule. An
  // `automatic` one, which no user asked for, skips a private torrent: its
  // tracker penalises announces off schedule.
  reannounce?(clientId: string, opts?: { automatic?: boolean }): RA<void>;
  // `addr` is host:port. False when the torrent already knows the peer.
  addPeer?(clientId: string, addr: string): RA<boolean>;
  // `path` as the torrent's `files` list it. A `background` reader's pieces come
  // after every other reader's.
  open?(clientId: string, path: string, opts?: { background?: boolean }): RA<TorrentReader>;
  // Renames a whole file of the torrent, `src` by its path on disk, and goes on sharing it
  // from `dst`, which `remove` then leaves alone.
  moveFile?(clientId: string, src: string, dst: string): RA<void>;
  // Files of the library got another name; some may be there by `moveFile`.
  renamed?(moves: { src: string; dst: string }[]): RA<void>;
  hook(hookUrl: string): Hook;
  downloadDir(): RA<string>;
  test(): Promise<Check>;
};

export type Player = {
  name: string;
  refresh(paths: string[]): RA<void>;
  // A URL that opens this title in the player's web UI, when it knows the title.
  locate(item: MediaItem): RA<string | undefined>;
  test(): Promise<Check>;
};

// Migration-time reads of a player's own state. Each is its own trait so an
// adapter implements only what its API exposes; the importer asks per
// capability with the guards. Skoop is the source of truth afterwards —
// none of this is polled.
export namespace Player {
  export type Libraries = {
    // Roots the player serves, by Skoop's kinds; several of one kind are
    // matched against Skoop's own roots of that kind.
    libraries(): RA<{ kind: Kind; paths: string[] }[]>;
  };
  export type Users = {
    users(): RA<{ id: string; name: string; admin: boolean }[]>;
  };
  // One row per title or episode the user touched. `key` matches `watch.key`
  // ("movie" or "S01E02"); seconds. Titles the player has no IMDb id for are
  // skipped, not guessed.
  export type ProgressRow = {
    imdbId: ImdbId;
    key: string;
    position: number;
    duration?: number;
    watched: boolean;
    updatedAt?: Temporal.Instant;
  };
  export type Progress = {
    progress(userId: string): RA<ProgressRow[]>;
  };

  export const hasLibraries = <T extends object>(p: T): p is T & Libraries => "libraries" in p;
  export const hasUsers = <T extends object>(p: T): p is T & Users => "users" in p;
  export const hasProgress = <T extends object>(p: T): p is T & Progress => "progress" in p;
}

// One library file to transform after import. `originalName` is the file's
// name inside the torrent and `releaseName` the torrent's; both survive the
// rename so providers can be matched against the actual release. `languages`
// and `sdh` are what signed-in users asked for, subtitle languages and plain
// or hearing-impaired; the subtitles enricher adds the server defaults.
export type Target = {
  item: MediaItem;
  season?: number;
  episode?: number;
  path: string;
  originalName: string;
  releaseName: string;
  languages?: string[];
  sdh?: boolean[];
  // A file still downloading is not at `path` yet (only its sidecars go
  // there): ffprobe opens `input`, and its bytes are read through `source`.
  input?: string;
  source?: Pick<TorrentReader, "size" | "read">;
};

// "retry": nothing to do yet (no subtitles published), try again later.
export type EnrichOutcome = { status: "done" | "skipped" | "retry"; note?: string };

// `essential`: the title cannot be played without it, so it runs ahead of
// the rest and its absence is a state the UI shows. `onProgress` is a ratio,
// reported only by enrichers that take long enough to need it.
export type Enricher = {
  name: string;
  essential: boolean;
  apply(t: Target, onProgress?: (ratio: number) => void): RA<EnrichOutcome>;
  test(): Promise<Check>;
};

// One flavour of subtitle for a file: a language, plain or for the hard of
// hearing (SDH). The two are different files and different wants.
export type SubVariant = { lang: string; sdh: boolean };

export type SubtitleQuery = Target & { languages: string[]; hash?: string };

// `language` is ISO 639-1 (optionally "-REGION"), lowercase; adapters map
// from provider codes.
export type SubtitleHit = {
  provider: string;
  id: string;
  language: string;
  release: string;
  hearingImpaired: boolean;
  forced: boolean;
  hashMatch: boolean;
  machineTranslated: boolean;
};

export type SubtitleProvider = {
  name: string;
  search(q: SubtitleQuery): RA<SubtitleHit[]>;
  download(hit: SubtitleHit): RA<Uint8Array>;
  test(): Promise<Check>;
};

// What a video file contains; `undefined` when no prober (ffprobe) is
// available, so only sidecars can be judged.
export type Probe = {
  streams(path: string): RA<MediaInfo | undefined>;
  subtitleTracks(path: string): RA<SubVariant[] | undefined>;
  // `duration` scales the progress of the full-read fallback; the cheap path reports none.
  keyframes(
    path: string,
    duration?: number,
    onProgress?: (ratio: number) => void,
  ): RA<Pick<Keyframes, "offset" | "times"> | undefined>;
  // The container's own index only, never the full read: for a file that is
  // not all there yet. `input` is what ffprobe and ffmpeg open, `cues` where
  // the index's bytes are read.
  keyframesFromCues(
    input: string,
    cues: Pick<TorrentReader, "read" | "close">,
  ): RA<Pick<Keyframes, "offset" | "times" | "positions"> | undefined>;
};
