// What the daemon's HTTP API takes and gives. Request bodies and query
// strings are what the daemon validates; responses are what it builds.
import * as v from "valibot";
import {
  bytes,
  Check,
  Device,
  DEVICE_NAME_MAX,
  Download,
  DownloadState,
  Enrichment,
  Episode,
  Event,
  Follow,
  FollowState,
  ImdbId,
  int,
  Kind,
  LibraryEntry,
  MediaItem,
  Parsed,
  PASSWORD_MIN,
  Release,
  Resolution,
  ROLES,
  RunView,
  RESOURCES,
  SCOPE_GROUPS,
  SCOPES,
  Scored,
  SearchOutcome,
  Skip,
  Skipped,
  Stream,
  Torrent,
  TorrentFile,
  USER_NAME,
  USER_NAME_MAX,
  UserPrefs,
  Swarm,
} from "./domain";
import { PAGE_MAX } from "./ids";
import { AbsolutePath, ClientsOverlay, IndexerEntry, IndexerSpec, Trackers } from "./settings";

export const positive = v.pipe(v.number(), v.integer(), v.minValue(1));
// A subtitle track of a file: `s` for a sidecar, `e` for an embedded one, then its index.
export const SubId = v.pipe(v.string(), v.regex(/^[se]\d+$/));
// A title's file: "movie", or the episode it holds.
export const FileKey = v.pipe(v.string(), v.regex(/^(movie|S\d{2}E\d{2})$/));
const nudge = v.pipe(v.number(), v.minValue(-600), v.maxValue(600));
// A query string is text; this reads a number out of it.
const secondsText = v.pipe(v.string(), v.transform(Number), v.number(), v.minValue(0));
// W3C trace context, the only shape a URL may carry one in.
export const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;

// `trace` names the request in the daemon's log (its trace_id), for bug reports.
export const ApiError = v.object({
  error: v.object({
    scope: v.string(),
    message: v.string(),
    code: v.optional(v.string()),
    params: v.optional(v.record(v.string(), v.union([v.string(), v.number()]))),
    trace: v.optional(v.string()),
  }),
});
export type ApiError = v.InferOutput<typeof ApiError>;

// ---- status ----------------------------------------------------------------

// Bumped on every wire change an app built against the previous level cannot
// read or make. The TV refuses a server below its minimum or above its own.
export const API_LEVEL = 1;

export const Health = v.object({
  // Public, so an app can tell before signing in whether it speaks this
  // server's wire. Absent from servers older than API levels, which are level 1.
  apiLevel: v.optional(v.pipe(v.number(), v.integer())),
  pid: v.number(),
  startedAt: v.string(),
  lastPass: v.optional(v.object({ at: v.string(), reason: v.string(), active: v.number() })),
  lastHook: v.optional(
    v.object({
      at: v.string(),
      client: v.string(),
      torrent: v.string(),
      event: v.string(),
      download: v.optional(v.number()),
    }),
  ),
  hooks: v.number(),
  watching: v.array(v.string()),
});
export type Health = v.InferOutput<typeof Health>;

// The subtitles enricher's rows of a title or download, by outcome.
export const SubsSummary = v.object({ done: v.number(), pending: v.number(), failed: v.number() });
export type SubsSummary = v.InferOutput<typeof SubsSummary>;
// What a card shows of a title, and all a list embeds of one; the rest
// (overview, release dates) is in the title's own reply. The names are here so
// a list can be filtered by who is in it or directed it.
export const CardTitle = v.pick(MediaItem, [
  "imdbId",
  "kind",
  "title",
  "year",
  "poster",
  "thumb",
  "backdrop",
  "runtimeMin",
  "status",
  "ratings",
  "genres",
  "language",
  "cast",
  "directors",
]);
export type CardTitle = v.InferOutput<typeof CardTitle>;

// Every list takes `limit` and `offset` and answers with one page of `rows`
// and the `total` there are; a caller that wants them all asks for the next
// page while `offset + rows.length < total`.
const pageQuery = (limit: number) => ({
  limit: v.optional(
    v.pipe(
      v.number(),
      v.integer(),
      v.minValue(1),
      v.maxValue(PAGE_MAX),
      v.description(`How many rows to return, at most ${PAGE_MAX}; ${limit} when absent.`),
    ),
    limit,
  ),
  offset: v.optional(
    v.pipe(
      v.number(),
      v.integer(),
      v.minValue(0),
      v.description("How many rows to skip: the previous page's offset plus its rows, while short of `total`."),
    ),
    0,
  ),
});
export const PageQuery = v.object(pageQuery(50));
export type PageQuery = v.InferInput<typeof PageQuery>;
const pageOf = <S extends v.GenericSchema>(row: S) => v.object({ rows: v.array(row), total: int });

// What a row and the detail both add to a download's stored row. `reason` is
// the last failure/abandon event's explanation, for failed downloads.
// `quality` is what the release name claims; the file on disk may say otherwise.
// `stream`: its client can play its files while they download.
const downloadFacts = {
  reason: v.optional(v.string()),
  quality: v.pick(Parsed, ["resolution", "source", "codec", "hdr"]),
  stream: v.optional(v.boolean()),
};
// A torrent's file in a list: its name without the folders, and the episode it holds.
export const DownloadFile = v.object({
  ...v.pick(TorrentFile, ["key", "bytes", "doneBytes"]).entries,
  name: v.string(),
});
export type DownloadFile = v.InferOutput<typeof DownloadFile>;
// A download as a list shows it; the magnet, the full paths of the torrent's
// files and each enrichment are in its detail.
export const DownloadRow = v.object({
  ...Download.entries,
  ...downloadFacts,
  release: v.omit(Release, ["magnet"]),
  item: v.optional(CardTitle),
  torrent: v.optional(v.object({ ...Torrent.entries, files: v.array(DownloadFile) })),
  subs: SubsSummary,
});
export type DownloadRow = v.InferOutput<typeof DownloadRow>;
// GET /api/downloads: without `state`, what the activity view shows, as the snapshot carries it.
export const DownloadsQuery = v.object({
  ...pageQuery(50),
  state: v.optional(
    v.pipe(
      DownloadState,
      v.description(
        "Only downloads in this state, however old: `downloading` for those in flight. Without it, those downloading or imported and any that settled in the last week.",
      ),
    ),
  ),
});
export type DownloadsQuery = v.InferInput<typeof DownloadsQuery>;
export const DownloadPage = pageOf(DownloadRow);
export type DownloadPage = v.InferOutput<typeof DownloadPage>;
// `swarm` only here, not in the snapshot: asking a client for peers is per torrent.
// `reannounce` and `addPeer`: whether the torrent's client takes those requests.
export const DownloadDetail = v.object({
  ...Download.entries,
  ...downloadFacts,
  item: v.optional(MediaItem),
  torrent: v.optional(Torrent),
  subs: v.array(Enrichment),
  events: v.array(Event),
  swarm: v.optional(Swarm),
  reannounce: v.optional(v.boolean()),
  addPeer: v.optional(v.boolean()),
});
export type DownloadDetail = v.InferOutput<typeof DownloadDetail>;

// An essential enrichment a file still lacks: queued, running (with a
// ratio when the enricher reports one) or given up on. Until it is done the
// file cannot be played in the web player.
export const Indexing = v.object({
  imdbId: v.string(),
  episodeKey: v.nullable(v.string()),
  name: v.string(),
  state: v.picklist(["pending", "failed"]),
  ratio: v.optional(v.number()),
  error: v.optional(v.string()),
});
export type Indexing = v.InferOutput<typeof Indexing>;
// A non-essential enrichment still queued for a file. Without a row the
// enricher was never asked; the title page tells the two apart.
export const Pending = v.object({ imdbId: v.string(), name: v.string(), enricher: v.string() });
export type Pending = v.InferOutput<typeof Pending>;
// `languages`: subtitle languages the daemon fetches (config), ISO 639-1;
// `sdh`: whether it fetches hearing-impaired ones by default. A user's own
// choices in /api/me/prefs add to both. `enrichers`: the ones configured,
// by name. `runs`: every enrichment request still in progress, and those
// that finished in the last week. `seedRatio`: the per-torrent target, what
// an imported download's ratio counts toward.
export const Snapshot = v.object({
  daemon: Health,
  // The daemon's package version; not in Health, which /health serves to anyone. Optional so
  // a newer TV app still reads an older daemon's snapshot.
  version: v.optional(v.string()),
  seedRatio: v.number(),
  downloads: v.array(DownloadRow),
  follows: v.array(Follow),
  players: v.array(v.string()),
  languages: v.array(v.string()),
  sdh: v.boolean(),
  enrichers: v.array(v.string()),
  indexing: v.array(Indexing),
  pending: v.array(Pending),
  runs: v.array(RunView),
});
export type Snapshot = v.InferOutput<typeof Snapshot>;

export const Instance = v.object({
  version: v.string(),
  // The web app's own version, as embedded in this binary.
  webVersion: v.string(),
  pid: v.number(),
  startedAt: v.string(),
  listen: v.string(),
  configFile: v.string(),
  dbFile: v.string(),
});
export type Instance = v.InferOutput<typeof Instance>;
export const HealthReport = v.object({ instance: Instance, checks: v.array(Check), at: v.string() });
export type HealthReport = v.InferOutput<typeof HealthReport>;
// GET /api/telemetry: whether the web app exports through /otel/* (the daemon
// at debug, and exporting itself), and the resource attributes to tag it with.
export const TelemetryView = v.object({ export: v.boolean(), resource: v.record(v.string(), v.string()) });
export type TelemetryView = v.InferOutput<typeof TelemetryView>;

// ---- enrichment ------------------------------------------------------------

// POST /api/enrich: a directory, a download's files, or both; `only` names
// enrichers, `force` redoes what is already done.
export const EnrichRequest = v.object({
  // A directory, or a title's folders on each drive that holds it.
  dirs: v.optional(v.pipe(v.array(AbsolutePath), v.minLength(1))),
  downloadId: v.optional(positive),
  only: v.optional(v.array(v.string())),
  force: v.optional(v.boolean()),
});
export type EnrichRequest = v.InferInput<typeof EnrichRequest>;
// POST /api/enrich: the run the request made (absent when nothing was
// left to do), and the files under `dirs` that could not become rows.
export const Enriched = v.object({ run: v.optional(RunView), queued: v.number(), skipped: v.array(Skipped) });
export type Enriched = v.InferOutput<typeof Enriched>;

// ---- titles ----------------------------------------------------------------

// GET /api/search
export const SearchQuery = v.object({
  q: v.pipe(v.string(), v.minLength(1)),
  kind: v.optional(Kind),
  ...pageQuery(20),
});
export type SearchQuery = v.InferInput<typeof SearchQuery>;
const ProfileId = v.pipe(
  v.string(),
  v.description("A quality profile id, one of get_title's `profiles.options`; the title's default when absent."),
);
// GET /api/items/:imdb/candidates
export const CandidatesQuery = v.object({
  season: v.optional(positive),
  episode: v.optional(v.pipe(positive, v.description("An episode of `season`."))),
  quality: v.optional(ProfileId),
});
export type CandidatesQuery = v.InferInput<typeof CandidatesQuery>;

// Enough to tell two titles of one name apart (year, kind, status, overview);
// the cast and directors are in the title's own reply.
export const SearchHit = v.object({
  ...v.omit(MediaItem, ["cast", "directors", "ids", "tagline"]).entries,
  inLibrary: v.boolean(),
});
export type SearchHit = v.InferOutput<typeof SearchHit>;
export const SearchPage = pageOf(SearchHit);
export type SearchPage = v.InferOutput<typeof SearchPage>;

// `progress`: the ratio of this episode's file in the download bringing it, once the client lists files.
export const EpisodeView = v.object({
  ...Episode.entries,
  key: v.string(),
  owned: v.boolean(),
  active: v.boolean(),
  progress: v.optional(v.number()),
});
export type EpisodeView = v.InferOutput<typeof EpisodeView>;
export const ItemDetail = v.object({
  item: MediaItem,
  owned: v.boolean(),
  seasons: v.array(v.object({ season: int, episodes: v.array(EpisodeView) })),
  // Quality profiles the user may pick, and the one this title gets by default.
  profiles: v.object({ options: v.array(v.object({ id: v.string(), label: v.string() })), default: v.string() }),
});
export type ItemDetail = v.InferOutput<typeof ItemDetail>;

export const PlayLink = v.object({ player: v.string(), url: v.string() });
export type PlayLink = v.InferOutput<typeof PlayLink>;

// One playable file of a title. `key` is "movie" or "S01E02". Sidecar
// subtitles are served as WebVTT; embedded text tracks are listed so the UI can
// say they exist, but only sidecars are served (extracting means reading the
// whole file).
export const SubtitleTrack = v.object({
  id: v.string(),
  source: v.picklist(["sidecar", "embedded"]),
  codec: v.string(),
  lang: v.optional(v.string()),
  title: v.optional(v.string()),
  forced: v.boolean(),
  sdh: v.boolean(),
  // Measured against the dialogue; absent until then. `rate` is already
  // applied to the track as served; `offset` is seconds the player shows it
  // later than its times say. `manual` is a viewer's nudge on top, kept with
  // the file so it holds for everyone (PUT /media/:imdb/:key/subs/:id/offset).
  timing: v.optional(v.object({ offset: v.number(), rate: v.number(), manual: v.optional(v.number()) })),
});
export type SubtitleTrack = v.InferOutput<typeof SubtitleTrack>;
// PUT /media/:imdb/:key/subs/:id/offset
export const SubtitleNudge = v.object({ seconds: nudge });
export type SubtitleNudge = v.InferInput<typeof SubtitleNudge>;
// GET /media/:imdb/:key/subs/:id: the cues between `from` and `to` seconds.
export const TimeWindow = v.object({ from: v.optional(secondsText, "0"), to: v.optional(secondsText, "600") });
export type TimeWindow = v.InferInput<typeof TimeWindow>;
// The query of every /media/…/hls/ URL. `s` tells two players on one file
// apart; the page picks it at random. A present `aac` or `notext` is a yes.
export const HlsQuery = v.object({
  s: v.optional(v.pipe(v.string(), v.maxLength(32)), ""),
  audio: v.optional(v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(0))),
  aac: v.optional(v.string()),
  access_token: v.optional(v.string()),
  sub: v.optional(SubId),
  notext: v.optional(v.string()),
  // Written back into every playlist line: nothing but the W3C shape gets through.
  traceparent: v.optional(v.pipe(v.string(), v.regex(TRACEPARENT))),
});
export type HlsQuery = v.InferInput<typeof HlsQuery>;
export const MediaFile = v.object({
  key: v.string(),
  name: v.string(),
  container: v.string(),
  size: bytes,
  duration: v.optional(v.number()),
  probed: v.boolean(),
  // Has a keyframe index, so it can be served as HLS.
  indexed: v.boolean(),
  // Seconds the HLS remux adds to the file's timeline (media.ts remuxArgs);
  // a cue timed against the file shows at its time plus this. Absent until indexed.
  offset: v.optional(v.number()),
  video: v.optional(Stream),
  audio: v.array(Stream),
  subtitles: v.array(SubtitleTrack),
  trickplay: v.optional(v.object({ interval: v.number(), cols: int, rows: int })),
  // Intro and credits as the skips enricher found them; empty until it has run.
  skips: v.array(Skip),
  // Still downloading in a client that reads it as it arrives; `downloaded` is
  // bytes on disk out of `size`. `ready` once the index and the first ten seconds
  // are here: before that Play is not offered and the playlist is empty.
  downloading: v.optional(v.object({ downloaded: v.number(), ready: v.boolean() })),
});
export type MediaFile = v.InferOutput<typeof MediaFile>;
// A title on several drives has a folder on each.
export const Deleted = v.object({ folders: v.array(v.string()), abandoned: v.number() });
export type Deleted = v.InferOutput<typeof Deleted>;
// DELETE /api/items/:imdb/episodes/:key: every path removed.
export const EpisodeDeleted = v.object({ removed: v.array(v.string()) });
export type EpisodeDeleted = v.InferOutput<typeof EpisodeDeleted>;
// DELETE /api/items/:imdb/seasons/:n: `abandoned` downloads, follows that now `skipped` it.
export const SeasonDeleted = v.object({ removed: v.array(v.string()), abandoned: v.number(), skipped: v.number() });
export type SeasonDeleted = v.InferOutput<typeof SeasonDeleted>;

// `reason` is set when nothing is acceptable: why, in the pipeline's words
// ("no indexers configured", "all 3 indexers failed: …"). `free` is the
// download dir's free bytes once in-flight downloads arrive, absent when the
// disk can't say; `keep` is disk.min_free_gb in bytes. A candidate fits
// when free − its size ≥ keep, a size unknown counting as 0.
export const Candidates = v.object({
  quality: v.string(),
  candidates: v.array(Scored),
  outcomes: v.array(SearchOutcome),
  reason: v.optional(v.string()),
  free: v.optional(v.number()),
  keep: v.number(),
});
export type Candidates = v.InferOutput<typeof Candidates>;

// What the title's files add up to (scan.ts), filled in by the background scan.
export const MediaSummary = v.object({
  files: int,
  probed: v.number(),
  sizeBytes: v.number(),
  resolution: v.optional(Resolution),
  hdr: v.boolean(),
  dv: v.boolean(),
  video: v.array(v.string()),
  audio: v.array(v.string()),
  // AC-3 / E-AC-3 / TrueHD / DTS: browsers other than Safari cannot decode these.
  dolby: v.boolean(),
  subs: v.picklist(["none", "sidecar", "embedded", "both"]),
});
export type MediaSummary = v.InferOutput<typeof MediaSummary>;
// Series: aired episodes (to today) against what is on disk. `firstOwned` is
// the lowest-numbered episode key on disk, a special only when there is
// nothing else: what "play" on the card opens before anything is watched.
export const EpisodeStats = v.object({
  aired: int,
  owned: int,
  seasons: int,
  latestAired: v.optional(v.string()),
  firstOwned: v.optional(v.string()),
});
export type EpisodeStats = v.InferOutput<typeof EpisodeStats>;
export const LibraryRow = v.object({
  ...LibraryEntry.entries,
  item: v.optional(CardTitle),
  subs: v.optional(SubsSummary),
  // Files of the title still waiting on an essential enrichment.
  indexing: v.optional(v.number()),
  media: v.optional(MediaSummary),
  episodes: v.optional(EpisodeStats),
  extras: v.optional(v.number()),
});
export type LibraryRow = v.InferOutput<typeof LibraryRow>;
export const LibraryPage = pageOf(LibraryRow);
export type LibraryPage = v.InferOutput<typeof LibraryPage>;

// ---- downloads and follows -------------------------------------------------

const ReleaseKey = v.pipe(
  v.string(),
  v.description("A candidate from find_releases: its `release.infoHash` in lower case, else its `release.title`."),
);
const Force = v.pipe(v.boolean(), v.description("Add `release` even when it leaves less than disk.min_free_gb free."));
export const AddRequest = v.object({
  imdbId: ImdbId,
  seasons: v.optional(v.pipe(v.array(positive), v.description("Only these seasons of a series."))),
  episode: v.optional(
    v.pipe(positive, v.description("With exactly one season in `seasons`, only this episode of it.")),
  ),
  replace: v.optional(v.pipe(v.boolean(), v.description("Fetch again even what is on disk or downloading."))),
  quality: v.optional(ProfileId),
  client: v.optional(v.string()),
  release: v.optional(ReleaseKey),
  force: v.optional(Force),
  // To be played while it downloads: to a client that can, the release likeliest to.
  stream: v.optional(v.boolean()),
});
export type AddRequest = v.InferInput<typeof AddRequest>;
export const AddResult = v.object({
  downloads: v.array(Download),
  skipped: v.array(v.object({ want: v.string(), reason: v.string() })),
  notes: v.array(v.string()),
});
export type AddResult = v.InferOutput<typeof AddResult>;
// PATCH /api/downloads/:id
export const PauseRequest = v.object({ paused: v.boolean() });
export type PauseRequest = v.InferInput<typeof PauseRequest>;
// POST /api/downloads/:id/swap: the release to swap to; without one, the best other release.
export const SwapRequest = v.object({ release: v.optional(ReleaseKey), force: v.optional(Force) });
export type SwapRequest = v.InferInput<typeof SwapRequest>;
// An IP, not a name: clients connect to peers by address. IPv6 in brackets.
const isPeerAddr = (s: string): boolean => {
  const m = /^(?:\[([^\]]+)\]|([^:]+)):(\d{1,5})$/.exec(s);
  const port = Number(m?.[3]);
  return (
    port >= 1 &&
    port <= 65_535 &&
    (m?.[1] !== undefined ? v.is(v.pipe(v.string(), v.ipv6()), m[1]) : v.is(v.pipe(v.string(), v.ipv4()), m?.[2] ?? ""))
  );
};
// POST /api/downloads/:id/peers
export const PeerRequest = v.object({
  addr: v.pipe(
    v.string(),
    v.trim(),
    v.check(isPeerAddr, "expected ip:port, like 203.0.113.5:6881 or [2001:db8::1]:6881"),
  ),
});
export type PeerRequest = v.InferInput<typeof PeerRequest>;

export const FollowRequest = v.object({
  imdbId: ImdbId,
  scope: v.pipe(
    v.string(),
    v.description(
      "What to follow: `*` a movie, `all` every episode, `new` episodes airing from now, `from:S02` that season on, `S02` one season, `S02E05` one episode.",
    ),
  ),
  quality: v.optional(v.string()),
  client: v.optional(v.string()),
});
export type FollowRequest = v.InferInput<typeof FollowRequest>;
// POST /api/follows/check: the follows named, or every active one.
export const FollowCheck = v.object({ ids: v.optional(v.array(positive)) });
export type FollowCheck = v.InferInput<typeof FollowCheck>;
// What checking a follow found and started.
export const FollowResult = v.object({ follow: Follow, downloads: v.array(Download), notes: v.array(v.string()) });
// PATCH /api/follows/:id; `skip: []` fetches deleted seasons again.
export const FollowPage = pageOf(Follow);
export type FollowPage = v.InferOutput<typeof FollowPage>;
export const FollowUpdate = v.object({ state: FollowState, skip: v.optional(v.array(int)) });
export type FollowUpdate = v.InferInput<typeof FollowUpdate>;

// ---- settings --------------------------------------------------------------

const IndexerName = v.pipe(v.string(), v.minLength(1), v.maxLength(40), v.regex(/^[a-z0-9][a-z0-9_-]*$/i));
// The same shape config.toml takes, tagged with the kind; `enabled` only on save.
export const IndexerSave = v.object({ name: IndexerName, spec: IndexerSpec, enabled: v.optional(v.boolean(), true) });
export type IndexerSave = v.InferInput<typeof IndexerSave>;
// A test of an unsaved form, or of a saved one by name.
// One from config.toml may be called anything.
export const IndexerTest = v.object({
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  spec: v.optional(IndexerSpec),
});
export type IndexerTest = v.InferInput<typeof IndexerTest>;
export const IndexerPatch = v.object({ enabled: v.optional(v.boolean()), spec: v.optional(IndexerSpec) });
export type IndexerPatch = v.InferInput<typeof IndexerPatch>;
// Settings › Indexers. `check` is the last live test of this daemon process. The API keys in `spec`
// stay behind (keys.ts): `api_key` is empty and an address has *** for its key. Sent back like that,
// or left empty, the saved one is kept.
export const IndexerView = v.object({ ...IndexerEntry.entries, check: v.optional(Check) });
export type IndexerView = v.InferOutput<typeof IndexerView>;
// One indexer a line: its search URL, or its Torznab URL with the API key.
export const IndexerImport = v.object({
  lines: v.pipe(
    v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(20_000))),
    v.minLength(1),
    v.maxLength(100),
  ),
});
export type IndexerImport = v.InferInput<typeof IndexerImport>;
// What became of one line, in the order they were sent. Without `indexer` it was not saved and
// `check` says why; `spec` is then as much as could be told, to finish by hand.
export const IndexerImported = v.object({
  check: Check,
  indexer: v.optional(IndexerView),
  spec: v.optional(IndexerSpec),
});
export type IndexerImported = v.InferOutput<typeof IndexerImported>;
// Every indexer as a line that importing takes back, API keys and all.
export const IndexerExport = v.object({ lines: v.array(v.string()) });
export type IndexerExport = v.InferOutput<typeof IndexerExport>;

// The announce list in force; from `config` ([indexers].trackers) it is read-only.
export const TrackersView = v.object({ trackers: v.array(v.string()), source: v.picklist(["config", "web"]) });
export type TrackersView = v.InferOutput<typeof TrackersView>;
export const TrackersRequest = v.object({ trackers: Trackers });
export type TrackersRequest = v.InferInput<typeof TrackersRequest>;

export const ClientsRequest = v.object({ ...ClientsOverlay.entries, url: v.pipe(v.string(), v.trim(), v.url()) });
export type ClientsRequest = v.InferInput<typeof ClientsRequest>;

// GET /api/settings/library/dirs. Kept as typed: a trailing slash means
// "inside this folder".
export const DirsQuery = v.object({ path: AbsolutePath });
export type DirsQuery = v.InferInput<typeof DirsQuery>;
// Subfolders matching what was typed so far, for the path picker.
export const DirsView = v.object({ exists: v.boolean(), dirs: v.array(v.string()) });
export type DirsView = v.InferOutput<typeof DirsView>;

// ---- users -----------------------------------------------------------------

const UserName = v.pipe(v.string(), v.minLength(1), v.maxLength(USER_NAME_MAX), v.regex(USER_NAME));
const Password = v.pipe(v.string(), v.minLength(PASSWORD_MIN));
// PATCH /api/me/prefs
export const PrefsPatch = v.partial(UserPrefs);
export type PrefsPatch = v.InferInput<typeof PrefsPatch>;
export const UserView = v.object({
  id: v.number(),
  name: v.string(),
  role: v.picklist(ROLES),
  createdAt: v.string(),
  // What people call the OpenID provider, for someone who signs in there.
  provider: v.optional(v.string()),
  // What their groups at that provider do to the role: `sets` it, so nobody here
  // can; or, for an account linked to one that was here already, `limits` it, to
  // `roleUpTo` if they have signed in there since groups were set.
  roleFromGroups: v.optional(v.picklist(["sets", "limits"])),
  roleUpTo: v.optional(v.picklist(ROLES)),
  // Whether they can be here at all. `activeFrom` names what keeps them turned off, where
  // an owner cannot turn them on: their groups at that provider, or the provider itself.
  active: v.boolean(),
  activeFrom: v.optional(v.picklist(["groups", "provider"])),
  // The provider has sent them here over SCIM: it turns them off and on, and sends them
  // again when they are removed here.
  managed: v.optional(v.boolean()),
});
export type UserView = v.InferOutput<typeof UserView>;
// GET /api/me: who the token belongs to.
export const Me = v.pick(UserView, ["name", "role"]);
export type Me = v.InferOutput<typeof Me>;
export const NewUser = v.object({ name: UserName, role: v.picklist(ROLES), password: Password });
export type NewUser = v.InferInput<typeof NewUser>;
export const UserPatch = v.object({
  name: v.optional(UserName),
  role: v.optional(v.picklist(ROLES)),
  password: v.optional(Password),
  active: v.optional(v.boolean()),
});
export type UserPatch = v.InferInput<typeof UserPatch>;

export const Login = v.object({ name: v.pipe(v.string(), v.minLength(1)), password: v.string() });
export type Login = v.InferInput<typeof Login>;
// The first owner, on a daemon nobody has claimed yet; `token` is the one it printed.
export const Claim = v.object({ token: v.string(), name: UserName, password: Password });
export type Claim = v.InferInput<typeof Claim>;
// /activate: the person's answer to a TV's code, and optionally a name for the TV.
export const DeviceDecision = v.object({
  code: v.string(),
  approve: v.boolean(),
  name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(DEVICE_NAME_MAX))),
});
export type DeviceDecision = v.InferInput<typeof DeviceDecision>;

// GET /oauth/device?code=: the TV waiting on a code the person typed.
// `device` is what the TV said about itself, unverified; shown so the person
// approving can tell their own box from a stranger's.
export const DeviceView = v.object({ client: v.string(), code: v.string(), device: v.optional(Device) });
export type DeviceView = v.InferOutput<typeof DeviceView>;
// SSE `device`: a TV has just asked for a code. `code` is the first six of
// its eight symbols — enough to prefill /activate, the last two still have
// to be read off the TV screen.
export const DeviceAsk = v.object({ code: v.string(), device: v.optional(Device) });
export type DeviceAsk = v.InferOutput<typeof DeviceAsk>;
// GET /api/me/devices: one per TV signed in as this user. `lastActive` is the
// last token refresh (ISO instant); `family` is what DELETE takes.
export const DeviceSessionView = v.object({ family: v.string(), device: v.nullable(Device), lastActive: v.string() });
export type DeviceSessionView = v.InferOutput<typeof DeviceSessionView>;
// GET /api/me/apps: one per third-party client this user granted access, all
// its grants together. `client` is its client_id (the URL of its metadata
// document), what DELETE takes; `resources` what of this server it reaches;
// `lastUsed` its last token refresh (ISO instants, like `grantedAt`).
// `verified`: the client_id is the app's own URL; a registered app's (RFC 7591)
// is not, and `name` is then the one it gave itself.
export const AppGrantView = v.object({
  client: v.string(),
  name: v.optional(v.string()),
  verified: v.boolean(),
  resources: v.array(v.picklist(RESOURCES)),
  scopes: v.array(v.picklist(SCOPES)),
  grantedAt: v.string(),
  lastUsed: v.string(),
});
export type AppGrantView = v.InferOutput<typeof AppGrantView>;
export const AppQuery = v.object({ client: v.string() });
// GET /oauth/consent?<authorization request>: a third-party client asking for
// access. `name` is the client's own claim; `clientHost` (its client_id's) and
// `redirectHost` (where the answer goes) are what the person can check it
// against. `loopback`: the answer goes to a port on this computer, which any
// program running there could have opened. `scopes` are what the person's
// role lets the client have; `groups` the same scopes as the page shows them
// (SCOPE_GROUPS, empty groups left out). `resources`: what of this server the
// grant reaches; both when the client asked for the whole origin.
// `verified` false: the client registered itself (RFC 7591), so `name` is
// anyone's to claim and `clientHost` is empty.
export const ConsentView = v.object({
  name: v.string(),
  verified: v.boolean(),
  clientHost: v.string(),
  redirectHost: v.string(),
  loopback: v.boolean(),
  scopes: v.array(v.picklist(SCOPES)),
  groups: v.array(v.object({ name: v.picklist(SCOPE_GROUPS.map((g) => g.name)), scopes: v.array(v.picklist(SCOPES)) })),
  resources: v.array(v.picklist(RESOURCES)),
});
export type ConsentView = v.InferOutput<typeof ConsentView>;
// POST /oauth/consent: the answer; `request` is the authorization request's
// query string. An approval must name the scopes the person ticked; the grant
// is those that were also asked for and are in their role, never more.
export const ConsentDecision = v.object({
  request: v.string(),
  approve: v.boolean(),
  scopes: v.optional(v.array(v.picklist(SCOPES))),
});
export type ConsentDecision = v.InferInput<typeof ConsentDecision>;
// Its reply: where the browser goes next, back to the client with a code or with access_denied.
export const ConsentRedirect = v.object({ redirect: v.string() });
export type ConsentRedirect = v.InferOutput<typeof ConsentRedirect>;

// Where a third-party client may have its answer sent (MCP 2025-11-25,
// Communication Security): https, or http to this computer on any port (RFC
// 8252 §7.3). RFC 6749 §3.1.2: never with a fragment.
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const isRedirectUri = (s: string): boolean => {
  if (!URL.canParse(s) || s.includes("#")) return false;
  const u = new URL(s);
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname));
};
const REGISTRABLE_GRANTS = ["authorization_code", "refresh_token"] as const;
const httpsUrl = v.pipe(
  v.string(),
  v.check((s) => URL.canParse(s) && new URL(s).protocol === "https:", "must be an https URL"),
);
// POST /oauth/register (RFC 7591 §2): the metadata a public client registers
// with. Unknown fields, `scope` among them, are dropped; null counts as absent.
// Without grant_types a client gets refresh too, as a CIMD client does. §3.2.1
// lets the server answer with other values than asked: whatever auth method a
// client asks for it is told `none`, and links that are not https are left out,
// so a desktop app is not turned away for either.
export const ClientRegistration = v.object({
  redirect_uris: v.pipe(
    v.array(
      v.pipe(
        v.string(),
        v.check(isRedirectUri, "each redirect URI must be https, or http on a loopback host, without a fragment"),
      ),
    ),
    v.minLength(1, "at least one redirect URI is required"),
    v.maxLength(10, "at most 10 redirect URIs"),
  ),
  token_endpoint_auth_method: v.pipe(
    v.optional(v.unknown()),
    v.transform((): "none" => "none"),
  ),
  grant_types: v.nullish(
    v.pipe(
      v.array(v.picklist(REGISTRABLE_GRANTS, "grant_types may be authorization_code and refresh_token")),
      v.check((g) => g.includes("authorization_code"), "the client must use the authorization code grant"),
    ),
    () => [...REGISTRABLE_GRANTS],
  ),
  response_types: v.nullish(
    v.pipe(
      v.array(v.literal("code", "response_types may only be code")),
      v.minLength(1, "response_types must be code"),
    ),
    () => ["code" as const],
  ),
  client_name: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(100, "client_name is at most 100 characters"))),
  client_uri: v.fallback(v.nullish(httpsUrl), undefined),
  logo_uri: v.fallback(v.nullish(httpsUrl), undefined),
});
export type ClientRegistration = v.InferOutput<typeof ClientRegistration>;
// GET /oauth/status: what the login page needs before it renders.
export const OAuthStatus = v.object({
  claimable: v.boolean(),
  user: v.nullable(v.object({ name: v.string(), role: v.picklist(ROLES) })),
  // What people call the OpenID provider, where signing in there works on this address.
  provider: v.optional(v.string()),
});
export type OAuthStatus = v.InferOutput<typeof OAuthStatus>;
// `error` on /login after a sign-in at the provider that did not work out:
// `unavailable` the provider is down or set up wrong, `failed` its answer was
// not good, `denied` it or the person said no, `ungrouped` it said nothing about
// their groups, which decide who gets in, `expired` this browser has no such
// sign-in under way, `insecure` this address is plain http, `throttled` too many
// failures, `off` they are turned off here.
export type SignInError =
  | "unavailable"
  | "failed"
  | "denied"
  | "ungrouped"
  | "expired"
  | "insecure"
  | "throttled"
  | "off";
// GET /api/me/provider: what someone can do about signing in at the OpenID
// provider themselves. No `provider` where that does not work on this address.
export const ProviderLink = v.object({
  provider: v.optional(v.string()),
  // The account there that signs in as them, and what it is called if the provider says.
  linked: v.optional(v.object({ as: v.optional(v.string()) })),
  // Whether they have a password, asked for before either change.
  password: v.boolean(),
  // Once linked, their groups there limit their role.
  roleFromGroups: v.boolean(),
  // The provider sent them over SCIM, so the two belong together and cannot be unlinked.
  managed: v.boolean(),
});
export type ProviderLink = v.InferOutput<typeof ProviderLink>;
// POST /oauth/oidc/link and /oauth/oidc/unlink.
export const ProviderLinkAsk = v.object({ password: v.optional(v.string()) });
export type ProviderLinkAsk = v.InferInput<typeof ProviderLinkAsk>;
// Why one of those did not work out, or `link` on /settings after the provider:
// `reauth` the provider did not ask who they are again, `taken` that account
// signs in as someone else here, `linked` they have one already, `password` it
// was wrong, `only_way_in` there would be no other, `raise` their groups there
// would give them a higher role, `managed` the provider looks after the account here.
export type LinkError = SignInError | "reauth" | "taken" | "linked" | "password" | "only_way_in" | "raise" | "managed";
// POST /oauth/token (RFC 6749 §5.1). The body is written by @jmondi/oauth2-server,
// so this is the contract the web client checks against, not a type the server binds to.
export const Grant = v.object({
  access_token: v.string(),
  expires_in: v.number(),
  refresh_token: v.optional(v.string()),
  scope: v.string(),
});
export type Grant = v.InferOutput<typeof Grant>;

// ---- watching --------------------------------------------------------------

// Where the caller stands in each file they have touched: partway
// (`position` seconds in) or `watched`. Per user, so it is not part of the
// shared library listing.
export const WatchView = v.object({
  imdbId: v.string(),
  key: v.string(),
  position: v.number(),
  duration: v.nullable(v.number()),
  watched: v.boolean(),
  updatedAt: v.string(),
});
export type WatchView = v.InferOutput<typeof WatchView>;
// `next` is, per show, the episode to offer next (core nextUp): only for
// series with something watched. `hidden` is, per title taken off Continue
// watching, when; it applies until a row of that title is newer. `resume`
// is Continue watching, in order; `hidden` stays for TV apps that predate
// it and work the row out themselves.
export const WatchState = v.object({
  rows: v.array(WatchView),
  next: v.record(v.string(), v.string()),
  hidden: v.record(v.string(), v.string()),
  resume: v.array(v.string()),
});
export type WatchState = v.InferOutput<typeof WatchState>;
// PUT /api/watch/:imdb/:key — a playback report (the daemon decides what it
// means; a glance changes nothing) or a manual mark.
export const WatchReport = v.union([
  v.object({ position: v.pipe(v.number(), v.minValue(0)), duration: v.optional(v.pipe(v.number(), v.minValue(0))) }),
  v.object({ watched: v.boolean() }),
]);
export type WatchReport = v.InferInput<typeof WatchReport>;
// PUT /api/watch/:imdb — mark every file on disk, or one season's; or take
// the title off Continue watching.
export const WatchMark = v.union([
  v.object({ watched: v.boolean(), season: v.optional(positive) }),
  v.object({ hidden: v.literal(true) }),
]);
export type WatchMark = v.InferInput<typeof WatchMark>;
// Short strings only: all of it goes into a log line.
const Said = v.pipe(v.string(), v.maxLength(300));
// POST /api/playback/:imdb/:key — what a player saw, logged under its
// traceparent so it sits beside the requests it made. `fallback` is a
// direct play that failed and is retried remuxed; `error` is one given up on.
export const PlaybackEvent = v.object({
  event: v.picklist(["start", "first_frame", "stall", "fallback", "error", "end"]),
  source: v.picklist(["direct", "hls"]),
  position: v.optional(v.pipe(v.number(), v.minValue(0))),
  // How long it took: to the first frame, or the stall that just ended.
  ms: v.optional(v.pipe(v.number(), v.minValue(0))),
  code: v.optional(Said),
  message: v.optional(Said),
  video: v.optional(Said),
  audio: v.optional(Said),
  decoder: v.optional(Said),
});
export type PlaybackEvent = v.InferInput<typeof PlaybackEvent>;

// ---- cast ------------------------------------------------------------------

// A screen's subtitle look, SDR and HDR. Keys are the web's SubtitleStyle;
// the receiver validates them itself, so here it only has to be an object.
export const CastStyle = v.object({
  style: v.record(v.string(), v.unknown()),
  styleHdr: v.record(v.string(), v.unknown()),
});
export type CastStyle = v.InferOutput<typeof CastStyle>;
// `codecs` are ffmpeg names the TV decodes; `direct`: the TV demuxes the file
// itself (the Android app), so it can take it as it is instead of the HLS remux.
export const CastCaps = v.object({ codecs: v.array(v.string()), hdr: v.boolean(), direct: v.optional(v.boolean()) });
export type CastCaps = v.InferOutput<typeof CastCaps>;
// A Cast device on the LAN that can show video. `caps` arrives from Skoop's
// own receiver once it is running. `subtitles` is the TV's own style, kept by
// the daemon: a screen's look is the screen's, whoever is casting to it.
export const CastDevice = v.object({
  id: v.string(),
  name: v.string(),
  model: v.string(),
  caps: v.optional(CastCaps),
  subtitles: v.optional(CastStyle),
});
export type CastDevice = v.InferOutput<typeof CastDevice>;
// `time` is the TV's position when it last reported (`at`); the page
// extrapolates from there while `state` is playing.
export const CastSession = v.object({
  device: v.string(),
  state: v.picklist(["connecting", "idle", "playing", "paused", "buffering"]),
  path: v.string(),
  time: v.number(),
  at: v.string(),
  duration: v.optional(v.number()),
  // Why playback stopped, when the TV said (finished, an error, cancelled).
  reason: v.optional(v.string()),
  subtitle: v.optional(v.string()),
});
export type CastSession = v.InferOutput<typeof CastSession>;
export const CastState = v.object({ devices: v.array(CastDevice), sessions: v.array(CastSession) });
export type CastState = v.InferOutput<typeof CastState>;
// `subtitle` is a track id of the file. A style sent here becomes the TV's.
const castSubtitles = {
  subtitle: v.optional(v.nullable(SubId)),
  offset: v.optional(nudge),
  style: v.optional(v.record(v.string(), v.unknown())),
  styleHdr: v.optional(v.record(v.string(), v.unknown())),
};
export const CastSubtitles = v.object(castSubtitles);
export type CastSubtitles = v.InferInput<typeof CastSubtitles>;
// What the page itself would play, token included, so the daemon repeats no URL logic.
const CastPath = v.pipe(
  v.string(),
  v.regex(/^\/media\/tt\d+\/(movie|S\d{2}E\d{2})\/(hls\/master\.m3u8|file)\?[^#]*\baccess_token=/),
);
export const CastLoad = v.object({
  path: CastPath,
  start: v.optional(v.pipe(v.number(), v.minValue(0))),
  title: v.optional(v.pipe(v.string(), v.maxLength(200))),
  label: v.optional(v.pipe(v.string(), v.maxLength(200))),
  ...castSubtitles,
});
export type CastLoad = v.InferInput<typeof CastLoad>;
export const CastCommand = v.variant("type", [
  v.object({ type: v.picklist(["play", "pause", "stop"]) }),
  v.object({ type: v.literal("seek"), seconds: v.pipe(v.number(), v.minValue(0)) }),
  v.object({ type: v.literal("subtitles"), ...castSubtitles }),
]);
export type CastCommand = v.InferInput<typeof CastCommand>;

// Daemon to receiver: LOAD.customData, and the body of a `subtitles` message.
// `track: null` turns subtitles off; an absent key leaves that setting alone.
export const ReceiverTrack = v.object({ url: v.string(), codec: v.optional(v.string()), embedded: v.boolean() });
export type ReceiverTrack = v.InferOutput<typeof ReceiverTrack>;
export const ReceiverSubtitles = v.object({
  track: v.optional(v.nullable(ReceiverTrack)),
  offset: v.optional(v.number()),
  // The viewer's SDR and HDR preferences, over the matching defaults.
  style: v.optional(v.record(v.string(), v.unknown())),
  styleHdr: v.optional(v.record(v.string(), v.unknown())),
  hdr: v.optional(v.boolean()),
});
export type ReceiverSubtitles = v.InferOutput<typeof ReceiverSubtitles>;

// ---- organize --------------------------------------------------------------

export const OrganizeQuery = v.object({
  kind: v.optional(Kind),
  root: v.optional(v.pipe(v.string(), v.description("One library root, as configured."))),
});
export type OrganizeQuery = v.InferInput<typeof OrganizeQuery>;
export const OrganizeMove = v.object({ src: v.string(), dst: v.string() });
export const OrganizeEntry = v.object({ root: v.string(), kind: Kind, path: v.string(), files: v.array(v.string()) });
export const OrganizeMatch = v.object({ score: v.number(), reasons: v.array(v.string()) });
export const OrganizeSkippedFile = v.object({ file: v.string(), reason: v.string() });
// One top-level folder or loose file in a library root and what organizing
// would do with it. `verified` is a confident match that apply takes as is;
// `note` says why there is nothing to do or why it needs a person:
// "already organized", "no media" (a leftover folder apply removes), "no
// confident match", "different file already in library", "metadata lookup failed".
export const OrganizeProposal = v.object({
  entry: OrganizeEntry,
  // The title and year read from the name.
  guess: v.string(),
  item: v.optional(MediaItem),
  candidates: v.array(MediaItem),
  // How well the best candidate matched the guess.
  best: v.optional(OrganizeMatch),
  moves: v.array(OrganizeMove),
  // Its destination holds a different file; apply leaves these alone.
  conflicts: v.array(OrganizeMove),
  skipped: v.array(OrganizeSkippedFile),
  verified: v.boolean(),
  note: v.optional(v.string()),
});
export type OrganizeProposal = v.InferOutput<typeof OrganizeProposal>;
// The entries a person accepted, by path as the plan gave it, each optionally
// with the title they chose for it. They are planned again before anything moves.
export const OrganizeAccepted = v.object({ path: v.string(), imdbId: v.optional(ImdbId) });
export const OrganizeRequest = v.object({ entries: v.pipe(v.array(OrganizeAccepted), v.minLength(1)) });
export type OrganizeRequest = v.InferInput<typeof OrganizeRequest>;
export const OrganizeAppliedMove = v.object({
  ...OrganizeMove.entries,
  strategy: v.picklist(["hardlink", "copy", "move", "dedupe", "repaired", "exists", "dropped", "replaced"]),
});
export const OrganizeApplied = v.object({
  path: v.string(),
  item: v.optional(MediaItem),
  moves: v.array(OrganizeAppliedMove),
  // Its old folder was removed.
  swept: v.boolean(),
});
export const OrganizeFailed = v.object({ path: v.string(), failure: v.string() });
export const OrganizeSkipped = v.object({ path: v.string(), reason: v.string() });
export const OrganizeResult = v.object({
  applied: v.array(OrganizeApplied),
  failed: v.array(OrganizeFailed),
  skipped: v.array(OrganizeSkipped),
});
export type OrganizeResult = v.InferOutput<typeof OrganizeResult>;
// Sent as each accepted entry starts, and again if it fails; `done` entries came before it.
export const OrganizeProgress = v.object({
  done: int,
  total: int,
  path: v.string(),
  failure: v.optional(v.string()),
});
export type OrganizeProgress = v.InferOutput<typeof OrganizeProgress>;

// ---- events ----------------------------------------------------------------

// SSE: `status` carries a Snapshot; `library` says the library listing
// changed; `cast` is the devices and sessions after any change to either;
// `organize` is an apply under way.
export const SseEvent = v.variant("event", [
  v.object({ event: v.literal("status"), data: Snapshot }),
  v.object({ event: v.literal("library"), data: v.array(LibraryRow) }),
  v.object({ event: v.literal("cast"), data: CastState }),
  v.object({ event: v.literal("organize"), data: OrganizeProgress }),
]);
export type SseEvent = v.InferOutput<typeof SseEvent>;
