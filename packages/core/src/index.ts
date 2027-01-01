export { buildAdapters, externalDownloader } from "./adapters";
export * from "./auth";
export { replaceFile } from "./files";
export * from "./db/auth";
export { ClientAdd, ClientRenamed, engine as builtinEngine, type Engine } from "./adapters/downloaders/builtin";
export { daemonClient, daemonReason, isDaemonError } from "./adapters/daemon";
export { isSecureUrl, underTest } from "./adapters/http";
export {
  LOGOUT_AGE_S,
  type OidcIdentity,
  type OidcLogout,
  oidcProvider,
  rolesFromGroups,
  scimRoleOf,
} from "./adapters/oidc";
export { clientMetadata, isClientIdUrl, isSpecialAddress, type ClientMetadata } from "./adapters/cimd";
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
export { cgroupUsage } from "./adapters/process";
export { decodeSubtitle, normalizeLanguage } from "./plan/subtitles";
export { keyframesPath, listable, readKeyframes, segments, type Segment } from "./plan/keyframes";
export { readTrickplay, TrickplayInfo, trickplayPaths } from "./plan/trickplay";
export { readSkips, skipsPath } from "./plan/skips";
export { looks, nudgeTiming, readTiming, type Track as TimingTrack, timingPath } from "./plan/timing";
export { subtitleProviders } from "./adapters/subtitles";
export {
  SCHEMA_URL,
  hookUrl,
  LIBRARY_DEFAULTS,
  loadSources,
  localUrl,
  parseConfig,
  parseToml,
  paths,
  TOKEN_NOTICE_DAYS,
  tokenDaysLeft,
  tokenEnds,
  publicUrl,
  ownOrigin,
  isOwnOrigin,
  lanAddresses,
  listenPort,
  type Config,
  type Sources,
} from "./config";
export * from "./db/scim";
export * from "./db/settings";
export * from "./db/watch";
export { type User, type WatchRow, type Session, type OAuthCode, type OAuthToken, type IndexerRow } from "./db/schema";
export { byGroup, checkService, collectChecks, type DoctorInput } from "./flow/doctor";
export {
  activeIndexers,
  defaultTrackers,
  importIndexers,
  indexerEntries,
  saveIndexer,
  webIndexer,
  withTrackers,
} from "./flow/indexers";
export { activeDownloaders, clearClients, clientsView, saveClients } from "./flow/clients";
export { effectiveLibrary, libraryView, saveLibrary, withFolders } from "./flow/library";
export { effectiveQuality, qualityView, saveQuality } from "./flow/quality";
export { openSettings, type Settings } from "./flow/settings";
export { playbackView, savePlayback } from "./flow/playback";
export { indexerFrom, lineOf as indexerLine } from "./adapters";
export {
  deleteFollow,
  emit,
  eventsSince,
  getFollow,
  getItem,
  getDownload,
  insertDownload,
  lastEventId,
  listEnrichments,
  listEvents,
  listFollows,
  listDownloads,
  listRuns,
  openDb,
  pruneEvents,
  restartClocks,
  updateFollow,
  upsertItem,
  type Db,
  type NewEnrichment,
  type NewRun,
} from "./db";
export { enqueue, runLabel, type EnrichHooks, type Queued } from "./flow/enrich";
export { runViews, type InFlight } from "./flow/runs";
export { type FollowResult } from "./flow/follow";
export { cached, confident, metadataService, plausible } from "./flow/metadata";
export { boot } from "./flow/boot";
export { configureLog, isLevel, log, redact, type Fields, type Level, type Logger, type Sink } from "./log";
export * from "./telemetry";
export {
  type EnrichPlan,
  type EnrichRequest,
  type Facts,
  type GrabOptions,
  type Request,
  type Requested,
  type DownloadView,
  type InflightFile,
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
  foldersOf,
  allRoots,
  rootsOf,
  rootOf,
  overlapping,
  libraryEntries,
  libraryIds,
  MOVIE,
  owned,
  walk,
  type MediaFile,
  type Sidecar,
} from "./plan/library";
export {
  CONFLICT,
  NO_MEDIA,
  applicable,
  placed,
  proposeAll,
  scanLibrary,
  type Outcome,
  type Proposal,
  type Resolution,
} from "./plan/organize";
export {
  dayOf,
  isStale,
  parseScope,
  planFollow,
  releasableAt,
  satisfied,
  scopeLabel,
  scopeText,
  type Scope,
} from "./plan/scope";
export { splitQuery, type Found } from "./plan/search";
export { planWants, type Want } from "./plan/wants";
export { norm } from "./vocabulary/match";
export { type Templates, templatesFrom } from "./vocabulary/naming";
export { VIDEO_EXT, parseRelease, resolutionOf } from "./vocabulary/parse";
export { BUILTIN, namedProfile, type Profile } from "./vocabulary/quality";
