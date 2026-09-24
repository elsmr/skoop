export { buildAdapters, externalDownloader } from "./adapters";
export * from "./auth";
export { backoff, type Backoff } from "./backoff";
export * from "./db/auth";
export { ClientAdd, engine as builtinEngine, type Engine } from "./adapters/downloaders/builtin";
export { daemonClient, daemonReason, isDaemonError } from "./adapters/daemon";
export {
  BACKDROPS as IMAGE_BACKDROPS,
  CACHE as IMAGE_CACHE,
  type Images,
  images,
  type Store as ImageStore,
  POSTERS as IMAGE_POSTERS,
  THUMBS as IMAGE_THUMBS,
} from "./adapters/images";
export { ffprobe, ffprobeCheck, PLAYABLE_CODECS, TEXT_CODECS } from "./adapters/probe";
export { decodeSubtitle } from "./plan/subtitles";
export { keyframesPath, readKeyframes, segments, type Segment } from "./plan/keyframes";
export { readTrickplay, TrickplayInfo, trickplayPaths } from "./plan/trickplay";
export { readSkips, skipsPath } from "./plan/skips";
export { looks, nudgeTiming, readTiming, type Track as TimingTrack, timingPath } from "./plan/timing";
export { subtitleProviders } from "./adapters/subtitles";
export {
  CustomIndexerSchema,
  SCHEMA_URL,
  TorznabIndexerSchema,
  hookUrl,
  LIBRARY_DEFAULTS,
  loadConfig,
  localUrl,
  parseConfig,
  parseToml,
  paths,
  publicUrl,
  ownOrigin,
  isOwnOrigin,
  lanAddresses,
  listenPort,
  type Config,
} from "./config";
export * from "./db/settings";
export * from "./db/watch";
export { IndexerSpec, type IndexerRow } from "./db/schema";
export { byGroup, collectChecks, type DoctorInput } from "./flow/doctor";
export {
  activeIndexers,
  defaultTrackers,
  indexerEntries,
  saveIndexer,
  webIndexer,
  type IndexerEntry,
} from "./flow/indexers";
export { activeDownloaders, clearClients, clientsView, saveClients, type ClientsView } from "./flow/clients";
export { effectiveLibrary, libraryView, saveLibrary, type LibrarySource, type LibraryView } from "./flow/library";
export { effectiveQuality, qualityView, saveQuality, type QualitySource, type QualityView } from "./flow/quality";
export { indexerFrom } from "./adapters";
export {
  deleteFollow,
  emit,
  eventsSince,
  getFollow,
  getItem,
  getDownload,
  lastEventId,
  listEnrichments,
  listEvents,
  listFollows,
  listDownloads,
  listRuns,
  openDb,
  pruneEvents,
  updateFollow,
  upsertItem,
  type Db,
  type NewEnrichment,
  type NewRun,
} from "./db";
export { enqueue, runLabel, Skipped, type EnrichHooks, type Queued } from "./flow/enrich";
export { RunView, runViews, type InFlight } from "./flow/runs";
export { type FollowResult } from "./flow/follow";
export { cached, confident, metadataService, plausible } from "./flow/metadata";
export type {
  Enrichment,
  EnrichmentRun,
  Event,
  Follow,
  Download,
  OAuthCode,
  OAuthToken,
  Session,
  User,
  WatchRow,
} from "./db/schema";
export { boot } from "./flow/boot";
export { configureLog, isLevel, log, type Fields, type Level, type Logger, type Sink } from "./log";
export * from "./telemetry";
export {
  type EnrichPlan,
  type EnrichRequest,
  type Facts,
  type GrabOptions,
  type Request,
  type Requested,
  type DownloadView,
  type Pipeline,
  releaseKey,
} from "./flow/pipeline";
export { freeBytes, gb, sameFilesystem } from "./plan/disk";
export { isStrategy, type Applied, type Move } from "./plan/import";
export {
  filesOf,
  imdbTag,
  key as episodeKey,
  seasonKey,
  wantKey,
  libraryEntries,
  libraryIds,
  MOVIE,
  owned,
  walk,
  type LibraryEntry,
  type MediaFile,
  type Sidecar,
} from "./plan/library";
export { CONFLICT, NO_MEDIA, apply, proposeAll, scan, type Proposal, type Resolution } from "./plan/organize";
export { dayOf, isStale, parseScope, releasableAt, scopeLabel, scopeText, type Scope } from "./plan/scope";
export { splitQuery, type Found, type Outcome } from "./plan/search";
export { planWants } from "./plan/wants";
export {
  Result,
  ResultAsync,
  attempt,
  attemptAsync,
  describe,
  err,
  errAsync,
  fail,
  invalid,
  fromSafe,
  lift,
  ok,
  okAsync,
  parse,
  parseJson,
  settle,
  traverse,
  type Failure,
  type R,
  type RA,
} from "./result";
export {
  FollowState,
  ImdbId,
  Keyframes,
  Kind,
  MediaInfo,
  MediaItem,
  Player,
  Skip,
  Skips,
  Stream,
  isHookEvent,
  isImdbId,
  isKind,
  isSdh,
  GROUPS,
  RUN_KINDS,
  type RunKind,
  type RatingSource,
  UserPrefs,
  Device,
  DEVICE_NAME_MAX,
  type Check,
  type Episode,
  type Group,
  type HookEvent,
  type Probe,
  type MetadataService,
  type Torrent,
  type Want,
} from "./types";
export { norm } from "./vocabulary/match";
export { templatesFrom } from "./vocabulary/naming";
export {
  RESOLUTIONS,
  VIDEO_EXT,
  type Parsed,
  parseRelease,
  resolutionOf,
  type Resolution as VideoResolution,
} from "./vocabulary/parse";
export { BUILTIN, namedProfile, type Profile, type Scored } from "./vocabulary/quality";
