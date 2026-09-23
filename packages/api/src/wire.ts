// What a client receives: ./types after Response.json, which turns every
// Temporal value into its ISO string. The server code uses ./types directly.
import type * as S from "./types";

export type Wire<T> = T extends Temporal.Instant | Temporal.PlainDate
  ? string
  : T extends object
    ? { [K in keyof T]: Wire<T[K]> }
    : T;

export type {
  Scored,
  Torrent,
  Health,
  Candidates,
  AddRequest,
  FollowRequest,
  ApiError,
  OAuthStatus,
  DeviceSessionView,
  DeviceAsk,
  DeviceView,
  Grant,
  SubsSummary,
  Indexing,
  Pending,
  RunView,
  RunKind,
  Skipped,
  EnrichRequest,
  PlayLink,
  Deleted,
  MediaFile,
  SubtitleTrack,
  Skip,
  Stream,
  MediaSummary,
  EpisodeStats,
  Resolution,
  CastDevice,
  CastSession,
  CastState,
  CastLoad,
  CastCaps,
  CastSubtitles,
  Check,
  Outcome,
  Role,
  IndexerSpec,
  IndexerView,
  IndexerTest,
  Instance,
  HealthReport,
  TrackersView,
  ClientsView,
  QualityView,
  LibraryView,
  DirsView,
  UserView,
  UserPrefs,
  RatingSource,
  WatchView,
  WatchState,
  WatchReport,
  WatchMark,
  PlaybackEvent,
} from "./types";
export type MediaItem = Wire<S.MediaItem>;
export type Episode = Wire<S.Episode>;
export type SearchHit = Wire<S.SearchHit>;
export type EpisodeView = Wire<S.EpisodeView>;
export type Download = Wire<S.Download>;
export type Event = Wire<S.Event>;
export type Enrichment = Wire<S.Enrichment>;
export type Follow = Wire<S.Follow>;
export type DownloadRow = Wire<S.DownloadRow>;
export type DownloadDetail = Wire<S.DownloadDetail>;
export type Snapshot = Wire<S.Snapshot>;
export type Enriched = Wire<S.Enriched>;
export type ItemDetail = Wire<S.ItemDetail>;
export type AddResult = Wire<S.AddResult>;
export type LibraryRow = Wire<S.LibraryRow>;
export type SseEvent = Wire<S.SseEvent>;
