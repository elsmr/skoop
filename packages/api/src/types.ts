// The wire: what the daemon's /api serves and the web package consumes.
// Domain types come straight from core; these only add the joins.
import type {
  Enrichment,
  Episode,
  Event,
  Follow,
  Job,
  LibraryEntry,
  MediaItem,
  Role,
  Scored,
  Stream,
  Torrent,
  VideoResolution,
} from "@skoop/core";

export type {
  Enrichment,
  Episode,
  Event,
  Follow,
  Job,
  MediaItem,
  Scored,
  Stream,
  Torrent,
  VideoResolution as Resolution,
} from "@skoop/core";

export type Health = {
  pid: number;
  startedAt: string;
  lastPass?: { at: string; reason: string; active: number };
  lastHook?: { at: string; client: string; torrent: string; event: string; job?: number };
  hooks: number;
  watching: string[];
};

// `reason` is the last failure/abandon event's explanation, for failed jobs.
export type JobRow = Job & { item?: MediaItem; torrent?: Torrent; subs: Enrichment[]; reason?: string };
export type JobDetail = JobRow & { events: Event[] };

// An essential enrichment a file still lacks: queued, running (with a
// ratio when the enricher reports one) or given up on. Until it is done the
// file cannot be played in the web player.
export type Indexing = {
  imdbId: string;
  episodeKey: string | null;
  name: string;
  state: "pending" | "failed";
  ratio?: number;
  error?: string;
};
// Where one enricher stands over the whole library; `done` counts skipped
// rows too (the file already had it). What is not essential never appears
// row by row, only here.
export type Tally = { enricher: string; essential: boolean; done: number; pending: number; failed: number };
// `languages`: subtitle languages the daemon fetches (config), ISO 639-1.
export type Snapshot = {
  daemon: Health;
  jobs: JobRow[];
  follows: Follow[];
  players: string[];
  languages: string[];
  indexing: Indexing[];
  enrichment: Tally[];
};

export type SearchHit = MediaItem & { inLibrary: boolean };

export type EpisodeView = Episode & { key: string; owned: boolean; active: boolean };
export type ItemDetail = {
  item: MediaItem;
  owned: boolean;
  seasons: { season: number; episodes: EpisodeView[] }[];
  // Quality profiles the user may pick, and the one this title gets by default.
  profiles: { options: { id: string; label: string }[]; default: string };
};

export type PlayLink = { player: string; url: string };

// One playable file of a title. `key` is "movie" or "S01E02". Sidecar
// subtitles are served as WebVTT; embedded text tracks are listed so the UI can
// say they exist, but only sidecars are served (extracting means reading the
// whole file).
export type SubtitleTrack = {
  id: string;
  source: "sidecar" | "embedded";
  codec: string;
  lang?: string;
  title?: string;
  forced: boolean;
  sdh: boolean;
};
export type MediaFile = {
  key: string;
  name: string;
  container: string;
  size: number;
  duration?: number;
  probed: boolean;
  // Has a keyframe index, so it can be served as HLS.
  indexed: boolean;
  video?: Stream;
  audio: Stream[];
  subtitles: SubtitleTrack[];
  trickplay?: { interval: number; cols: number; rows: number };
};
export type Deleted = { folder?: string; abandoned: number };

export type Candidates = { profile: string; candidates: Scored[] };

export type AddRequest = {
  imdbId: string;
  seasons?: number[];
  episode?: number;
  replace?: boolean;
  profile?: string;
  client?: string;
  // `releaseKey` of a candidate: info hash, else title.
  release?: string;
};
export type AddResult = { jobs: Job[]; skipped: { want: string; reason: string }[]; notes: string[] };

export type FollowRequest = { imdbId: string; scope: string; profile?: string; client?: string };

export type SubsSummary = { done: number; pending: number; failed: number };
// What the title's files add up to (scan.ts), filled in by the background scan.
export type MediaSummary = {
  files: number;
  probed: number;
  sizeBytes: number;
  resolution?: VideoResolution;
  hdr: boolean;
  dv: boolean;
  video: string[];
  audio: string[];
  // AC-3 / E-AC-3 / TrueHD / DTS: browsers other than Safari cannot decode these.
  dolby: boolean;
  subs: "none" | "sidecar" | "embedded" | "both";
};
// Shows: aired episodes (to today) against what is on disk. `latestOwned` is
// the highest-numbered episode key on disk, what "play" on the card opens.
export type EpisodeStats = {
  aired: number;
  owned: number;
  seasons: number;
  latestAired?: string;
  latestOwned?: string;
};
export type LibraryRow = LibraryEntry & {
  item?: MediaItem;
  subs?: SubsSummary;
  // Files of the title still waiting on an essential enrichment.
  indexing?: number;
  media?: MediaSummary;
  episodes?: EpisodeStats;
  extras?: number;
};

export type ApiError = { error: { scope: string; message: string } };

// GET /oauth/status: what the login page needs before it renders.
export type OAuthStatus = { claimable: boolean; user: { name: string; role: Role } | null };
// POST /oauth/token (RFC 6749 §5.1). The body is written by @jmondi/oauth2-server,
// so this is the contract the web client checks against, not a type the server binds to.
export type Grant = { access_token: string; expires_in: number; refresh_token?: string; scope: string };

// A Cast device on the LAN that can show video, and what skoop has playing
// on it. `caps` arrives from skoop's own receiver once it is running: the
// codecs (ffmpeg names) the TV decodes, and whether it shows HDR.
export type CastDevice = { id: string; name: string; model: string; caps?: CastCaps };
export type CastCaps = { codecs: string[]; hdr: boolean };
// `time` is the TV's position when it last reported (`at`); the page
// extrapolates from there while `state` is playing.
export type CastSession = {
  device: string;
  state: "connecting" | "idle" | "playing" | "paused" | "buffering";
  path: string;
  time: number;
  at: string;
  duration?: number;
  // Why playback stopped, when the TV said (finished, an error, cancelled).
  reason?: string;
  subtitle?: string;
};
export type CastState = { devices: CastDevice[]; sessions: CastSession[] };
// `subtitle` is a track id of the file; style keys are the web's SubtitleStyle.
export type CastSubtitles = {
  subtitle?: string | null;
  offset?: number;
  style?: Record<string, unknown>;
  styleHdr?: Record<string, unknown>;
};
export type CastLoad = CastSubtitles & { path: string; start?: number; title?: string; label?: string };

// SSE: `status` carries a Snapshot; `library` says the library listing
// changed; `cast` is the devices and sessions after any change to either.
export type SseEvent =
  | { event: "status"; data: Snapshot }
  | { event: "library"; data: LibraryRow[] }
  | { event: "cast"; data: CastState };
