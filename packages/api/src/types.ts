// The wire: what the daemon's /api serves and the web package consumes.
// Domain types come straight from core; these only add the joins.
import type {
  Check,
  Device,
  Enrichment,
  Episode,
  Event,
  Follow,
  IndexerEntry,
  Download,
  LibraryEntry,
  MediaItem,
  Outcome,
  Parsed,
  Role,
  RunView,
  Scored,
  Skip,
  Skipped,
  Stream,
  Torrent,
  VideoResolution,
} from "@skoop/core";

export type {
  Check,
  Device,
  ClientsView,
  QualityView,
  Enrichment,
  EnrichmentRun,
  EnrichRequest,
  Episode,
  Event,
  Follow,
  IndexerEntry,
  IndexerSpec,
  Download,
  MediaItem,
  Outcome,
  Parsed,
  Role,
  RunKind,
  RunView,
  Scored,
  Skip,
  Skipped,
  Stream,
  Torrent,
  RatingSource,
  UserPrefs,
  VideoResolution as Resolution,
} from "@skoop/core";

export type Health = {
  pid: number;
  startedAt: string;
  lastPass?: { at: string; reason: string; active: number };
  lastHook?: { at: string; client: string; torrent: string; event: string; download?: number };
  hooks: number;
  watching: string[];
};

// `reason` is the last failure/abandon event's explanation, for failed downloads.
// `quality` is what the release name claims; the file on disk may say otherwise.
export type DownloadRow = Download & {
  item?: MediaItem;
  torrent?: Torrent;
  subs: Enrichment[];
  reason?: string;
  quality: Pick<Parsed, "resolution" | "source" | "codec" | "hdr">;
};
export type DownloadDetail = DownloadRow & { events: Event[] };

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
// A non-essential enrichment still queued for a file. Without a row the
// enricher was never asked; the title page tells the two apart.
export type Pending = { imdbId: string; name: string; enricher: string };
// `languages`: subtitle languages the daemon fetches (config), ISO 639-1;
// `sdh`: whether it fetches hearing-impaired ones by default. A user's own
// choices in /api/me/prefs add to both. `enrichers`: the ones configured,
// by name. `runs`: every enrichment request still in progress, and those
// that finished in the last week. `seedRatio`: the per-torrent target, what
// an imported download's ratio counts toward.
export type Snapshot = {
  daemon: Health;
  seedRatio: number;
  downloads: DownloadRow[];
  follows: Follow[];
  players: string[];
  languages: string[];
  sdh: boolean;
  enrichers: string[];
  indexing: Indexing[];
  pending: Pending[];
  runs: RunView[];
};

// POST /api/enrich: the run the request made (absent when nothing was
// left to do), and the files under `dir` that could not become rows.
export type Enriched = { run?: RunView; queued: number; skipped: Skipped[] };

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
  // Measured against the dialogue; absent until then. `rate` is already
  // applied to the track as served; `offset` is seconds the player shows it
  // later than its times say. `manual` is a viewer's nudge on top, kept with
  // the file so it holds for everyone (PUT /media/:imdb/:key/subs/:id/offset).
  timing?: { offset: number; rate: number; manual?: number };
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
  // Seconds the HLS remux adds to the file's timeline (media.ts remuxArgs);
  // a cue timed against the file shows at its time plus this. Absent until indexed.
  offset?: number;
  video?: Stream;
  audio: Stream[];
  subtitles: SubtitleTrack[];
  trickplay?: { interval: number; cols: number; rows: number };
  // Intro and credits as the skips enricher found them; empty until it has run.
  skips: Skip[];
};
export type Deleted = { folder?: string; abandoned: number };

// `reason` is set when nothing is acceptable: why, in the pipeline's words
// ("no indexers configured", "all 3 indexers failed: …").
export type Candidates = { quality: string; candidates: Scored[]; outcomes: Outcome[]; reason?: string };

// Settings › Indexers. `check` is the last live test of this daemon process.
export type IndexerView = IndexerEntry & { check?: Check };
// A test of an unsaved form, or of a saved one by name.
export type IndexerTest = { name: string; spec: IndexerEntry["spec"] } | { name: string };

export type Instance = {
  version: string;
  pid: number;
  startedAt: string;
  listen: string;
  configFile: string;
  dbFile: string;
};
export type HealthReport = { instance: Instance; checks: Check[]; at: string };

// The announce list in force; from `config` ([indexers].trackers) it is read-only.
export type TrackersView = { trackers: string[]; source: "config" | "web" };

// Where each library root is in force from. Only "web" and "default" can be
// changed here; env and config.toml are edited where they live.
export type LibraryView = Record<"movies" | "series", { path: string; source: "env" | "config" | "web" | "default" }>;
// Subfolders matching what was typed so far, for the path picker.
export type DirsView = { exists: boolean; dirs: string[] };

export type UserView = { id: number; name: string; role: Role; createdAt: string };

export type AddRequest = {
  imdbId: string;
  seasons?: number[];
  episode?: number;
  replace?: boolean;
  quality?: string;
  client?: string;
  // `releaseKey` of a candidate: info hash, else title.
  release?: string;
};
export type AddResult = { downloads: Download[]; skipped: { want: string; reason: string }[]; notes: string[] };

export type FollowRequest = { imdbId: string; scope: string; quality?: string; client?: string };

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
// Series: aired episodes (to today) against what is on disk. `firstOwned` is
// the lowest-numbered episode key on disk, what "play" on the card opens
// before anything is watched.
export type EpisodeStats = {
  aired: number;
  owned: number;
  seasons: number;
  latestAired?: string;
  firstOwned?: string;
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

// Where the caller stands in each file they have touched: partway
// (`position` seconds in) or `watched`. Per user, so it is not part of the
// shared library listing. `next` is, per show, the episode to offer next
// (core nextUp): only for series with something watched. `hidden` is, per
// title taken off Continue watching, when; it applies until a row of that
// title is newer.
export type WatchView = {
  imdbId: string;
  key: string;
  position: number;
  duration: number | null;
  watched: boolean;
  updatedAt: string;
};
// `resume` is Continue watching, in order; `hidden` stays for TV apps that
// predate it and work the row out themselves.
export type WatchState = {
  rows: WatchView[];
  next: Record<string, string>;
  hidden: Record<string, string>;
  resume: string[];
};
// PUT /api/watch/:imdb/:key — a playback report (the daemon decides what it
// means; a glance changes nothing) or a manual mark.
export type WatchReport = { position: number; duration?: number } | { watched: boolean };
// PUT /api/watch/:imdb — mark every file on disk, or one season's; or take
// the title off Continue watching.
export type WatchMark = { watched: boolean; season?: number } | { hidden: true };
// POST /api/playback/:imdb/:key — what a player saw, logged under its
// traceparent so it sits beside the requests it made. `fallback` is a
// direct play that failed and is retried remuxed; `error` is one given up on.
export type PlaybackEvent = {
  event: "start" | "first_frame" | "stall" | "fallback" | "error" | "end";
  source: "direct" | "hls";
  position?: number;
  // How long it took: to the first frame, or the stall that just ended.
  ms?: number;
  code?: string;
  message?: string;
  video?: string;
  audio?: string;
  decoder?: string;
};

// `trace` names the request in the daemon's log (its trace_id), for bug reports.
export type ApiError = {
  error: { scope: string; message: string; code?: string; params?: Record<string, string | number>; trace?: string };
};

// GET /oauth/device?code=: the TV waiting on a code the person typed.
// `device` is what the TV said about itself, unverified; shown so the person
// approving can tell their own box from a stranger's.
export type DeviceView = { client: string; code: string; device?: Device };
// SSE `device`: a TV has just asked for a code. `code` is the first six of
// its eight symbols — enough to prefill /activate, the last two still have
// to be read off the TV screen.
export type DeviceAsk = { code: string; device?: Device };
// GET /api/me/devices: one per TV signed in as this user. `lastActive` is the
// last token refresh (ISO instant); `family` is what DELETE takes.
export type DeviceSessionView = { family: string; device: Device | null; lastActive: string };
// GET /oauth/status: what the login page needs before it renders.
export type OAuthStatus = { claimable: boolean; user: { name: string; role: Role } | null };
// POST /oauth/token (RFC 6749 §5.1). The body is written by @jmondi/oauth2-server,
// so this is the contract the web client checks against, not a type the server binds to.
export type Grant = { access_token: string; expires_in: number; refresh_token?: string; scope: string };

// A Cast device on the LAN that can show video, and what skoop has playing
// on it. `caps` arrives from skoop's own receiver once it is running: the
// codecs (ffmpeg names) the TV decodes, and whether it shows HDR.
// `subtitles` is the TV's own style, kept by the daemon: a screen's look is
// the screen's, whoever is casting to it. Keys are the web's SubtitleStyle.
// `direct`: the TV demuxes the file itself (the Android app), so it can take
// it as it is instead of the HLS remux.
export type CastDevice = { id: string; name: string; model: string; caps?: CastCaps; subtitles?: CastStyle };
export type CastCaps = { codecs: string[]; hdr: boolean; direct?: boolean };
export type CastStyle = { style: Record<string, unknown>; styleHdr: Record<string, unknown> };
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
// `subtitle` is a track id of the file. A style sent here becomes the TV's.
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
