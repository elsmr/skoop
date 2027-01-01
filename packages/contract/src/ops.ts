// Every JSON route of the daemon's API, as data: the HTTP routes and the MCP
// tools are both generated from this table (api ops.ts, mcp.ts), so a route
// and its tool cannot disagree on a field, a scope or a reply.
import * as v from "valibot";
import {
  AddRequest,
  AddResult,
  AppGrantView,
  AppQuery,
  CandidatesQuery,
  CastCommand,
  CastLoad,
  CastSession,
  CastState,
  Candidates,
  ClientsRequest,
  Deleted,
  DeviceSessionView,
  DirsQuery,
  DirsView,
  DownloadDetail,
  DownloadPage,
  DownloadsQuery,
  Enriched,
  EnrichRequest,
  EpisodeDeleted,
  FileKey,
  FollowCheck,
  FollowPage,
  FollowRequest,
  FollowResult,
  FollowUpdate,
  HealthReport,
  IndexerExport,
  IndexerImport,
  IndexerImported,
  IndexerPatch,
  IndexerSave,
  IndexerTest,
  IndexerView,
  ItemDetail,
  LibraryPage,
  Me,
  MediaFile,
  NewUser,
  OrganizeProposal,
  OrganizeQuery,
  OrganizeRequest,
  OrganizeResult,
  PageQuery,
  PauseRequest,
  PeerRequest,
  PlaybackEvent,
  PlayLink,
  positive,
  PrefsPatch,
  SearchPage,
  SearchQuery,
  SeasonDeleted,
  Snapshot,
  SwapRequest,
  TelemetryView,
  TrackersRequest,
  TrackersView,
  UserPatch,
  UserView,
  ProviderLink,
  WatchMark,
  WatchReport,
  WatchState,
} from "./api";
import { type AuthScope, SCOPES, Check, Download, Enrichment, Follow, ImdbId, UserPrefs } from "./domain";
import {
  ClientsView,
  LibraryOverlay,
  LibraryView,
  PlaybackOverlay,
  PlaybackView,
  QualityOverlay,
  QualityView,
  SettingsPatch,
  SettingsView,
} from "./settings";

type Schema = v.GenericSchema;
type Fields = v.ObjectSchema<v.ObjectEntries, undefined>;

// MCP ToolAnnotations: hints a client may show or act on (ask before a
// destructive call, retry an idempotent one), never a security boundary.
// `openWorldHint`: the tool reaches past this daemon (indexers, metadata).
export type ToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
};
export type Tool = { name: string; title: string; annotations: ToolAnnotations };

// `params` and `query` arrive as text and are read into their schema's types
// (numbers, a present flag as true) before validation; declare them as what
// they mean, not as strings. `summary` is also the tool's description, so it
// is written for someone deciding whether to call it.
type Base = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: `/api/${string}`;
  scope: AuthScope;
  summary: string;
  params?: Fields;
  query?: Fields;
  output: Schema;
};
// A tool's arguments are its params, query and body merged into one object,
// so a tool's body has to be one too.
export type Op = (Base & { body?: Schema; tool?: undefined }) | (Base & { body?: Fields; tool: Tool });

const Id = v.object({ id: positive });
const Imdb = v.object({ imdb: ImdbId });
const File = v.object({ imdb: ImdbId, key: FileKey });
const Deletion = v.object({ deleted: v.boolean() });
const Done = v.object({});

export const ops = {
  listFollows: {
    method: "GET",
    path: "/api/follows",
    scope: "library:read",
    summary:
      "The follows, a page at a time (`limit`, `offset`, out of `total`): each a show or movie Skoop watches and downloads new episodes or a release of as they appear.",
    query: PageQuery,
    output: FollowPage,
    tool: {
      name: "list_follows",
      title: "List follows",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
  },
  follow: {
    method: "POST",
    path: "/api/follows",
    scope: "follows:write",
    summary: "Follow a title so Skoop downloads what it wants of it as releases appear.",
    body: FollowRequest,
    output: Follow,
    tool: {
      name: "follow",
      title: "Follow a title",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
  },
  checkFollows: {
    method: "POST",
    path: "/api/follows/check",
    scope: "follows:write",
    summary:
      "Search now for what the named follows (or every active one) still want, instead of waiting for the timer.",
    body: FollowCheck,
    output: v.array(FollowResult),
    tool: {
      name: "check_follows",
      title: "Check follows now",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
  },
  updateFollow: {
    method: "PATCH",
    path: "/api/follows/:id",
    scope: "follows:write",
    summary: "Pause or resume a follow; `skip: []` fetches seasons that were deleted again.",
    params: Id,
    body: FollowUpdate,
    output: Follow,
    tool: {
      name: "update_follow",
      title: "Pause or resume a follow",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
  },
  unfollow: {
    method: "DELETE",
    path: "/api/follows/:id",
    scope: "follows:write",
    summary: "Stop following a title. What is already downloaded stays.",
    params: Id,
    output: Deletion,
    tool: {
      name: "unfollow",
      title: "Unfollow a title",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
  },
  status: {
    method: "GET",
    path: "/api/status",
    scope: "library:read",
    summary:
      "What the activity view shows: daemon health, recent downloads, follows, enrichment runs and what is still indexing.",
    output: Snapshot,
  },
  listDownloads: {
    method: "GET",
    path: "/api/downloads",
    scope: "library:read",
    summary:
      "Downloads still downloading or imported and any that settled in the last week, or every one in `state`, a page at a time (`limit`, `offset`, out of `total`): each torrent's progress as its client reports it, a count of its subtitles by outcome, and why a failed one failed. get_download has the rest.",
    query: DownloadsQuery,
    output: DownloadPage,
    tool: {
      name: "list_downloads",
      title: "List downloads",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
  },
  addDownload: {
    method: "POST",
    path: "/api/downloads",
    scope: "downloads:write",
    summary:
      "Download a title: for a series the aired episodes neither on disk nor downloading, for a movie one release unless it is already there. Searches the indexers and hands the best release of each to a torrent client; the reply says what was added, what was skipped and why.",
    body: AddRequest,
    output: AddResult,
    tool: {
      name: "add_download",
      title: "Download a title",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
  },
  getDownload: {
    method: "GET",
    path: "/api/downloads/:id",
    scope: "library:read",
    summary:
      "One download in full: its release, torrent progress and event history, and its peers and trackers where its client can say.",
    params: Id,
    output: DownloadDetail,
    tool: {
      name: "get_download",
      title: "Get a download",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
  },
  removeDownload: {
    method: "DELETE",
    path: "/api/downloads/:id",
    scope: "downloads:write",
    summary:
      "Stop a download: its torrent is removed from the client together with the data it downloaded, unless `keepFiles`, and the download is marked failed as removed.",
    params: Id,
    query: v.object({
      keepFiles: v.optional(v.pipe(v.boolean(), v.description("Leave the torrent's downloaded data on disk."))),
    }),
    output: Download,
    tool: {
      name: "remove_download",
      title: "Remove a download",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
  },
  pauseDownload: {
    method: "PATCH",
    path: "/api/downloads/:id",
    scope: "downloads:write",
    summary:
      "Pause or resume a download in its torrent client; only a download still downloading, on a client that can pause.",
    params: Id,
    body: PauseRequest,
    output: Download,
    tool: {
      name: "pause_download",
      title: "Pause or resume a download",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
  },
  swapRelease: {
    method: "POST",
    path: "/api/downloads/:id/swap",
    scope: "downloads:write",
    summary:
      "Replace a download still in flight with another release of the same title or episode: the one named, else the best other. The new torrent is added first, then the old one is removed with its data.",
    params: Id,
    body: SwapRequest,
    output: Download,
    tool: {
      name: "swap_release",
      title: "Swap a download's release",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
  },
  reannounce: {
    method: "POST",
    path: "/api/downloads/:id/reannounce",
    scope: "downloads:write",
    summary: "Ask the download's torrent client to find more peers now; refused when its client cannot.",
    params: Id,
    output: v.object({ reannounced: v.literal(true) }),
  },
  addPeer: {
    method: "POST",
    path: "/api/downloads/:id/peers",
    scope: "downloads:write",
    summary: "Hand the download's torrent client a peer by address; `added` is false when the torrent already knew it.",
    params: Id,
    body: PeerRequest,
    output: v.object({ added: v.boolean() }),
  },
  enrichDownload: {
    method: "POST",
    path: "/api/downloads/:id/enrich",
    scope: "downloads:write",
    summary: "Run the download's pending enrichments now.",
    params: Id,
    output: v.array(Enrichment),
  },
  processAll: {
    method: "POST",
    path: "/api/process",
    scope: "downloads:write",
    summary:
      "Run a pass now: advance every download with its client, run the enrichments that are due and check the follows that are.",
    output: v.array(Download),
  },
  reindex: {
    method: "POST",
    path: "/api/items/:imdb/index/:key",
    scope: "library:read",
    summary: "Index a file for the web player now, its essential enrichments; one already running is not an error.",
    params: File,
    output: v.object({ queued: v.number() }),
  },
  enrich: {
    method: "POST",
    path: "/api/enrich",
    scope: "downloads:write",
    summary:
      "Queue enrichments for a directory or a download's files and start them; the reply is the run as the snapshot will show it.",
    body: EnrichRequest,
    output: Enriched,
  },
  searchTitles: {
    method: "GET",
    path: "/api/search",
    scope: "library:read",
    summary:
      "Search the metadata providers for movies and series by title, a page at a time (`limit`, `offset`, out of `total`); each hit says whether it is already in the library. get_title has the cast and the episodes.",
    query: SearchQuery,
    output: SearchPage,
    tool: {
      name: "search_titles",
      title: "Search titles",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
  },
  getTitle: {
    method: "GET",
    path: "/api/items/:imdb",
    scope: "library:read",
    summary:
      "One title: its metadata, every season and episode with which are on disk or downloading, and the quality profiles it can be downloaded in.",
    params: Imdb,
    output: ItemDetail,
    tool: {
      name: "get_title",
      title: "Get a title",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
  },
  deleteTitle: {
    method: "DELETE",
    path: "/api/items/:imdb",
    scope: "library:write",
    summary:
      "Delete a title from disk: its downloads still downloading or seeding are removed with their data, its folder on every library root is deleted and the media players are told. Follows stay.",
    params: Imdb,
    output: Deleted,
    tool: {
      name: "delete_title",
      title: "Delete a title",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
  },
  listFiles: {
    method: "GET",
    path: "/api/items/:imdb/files",
    scope: "library:read",
    summary: "A title's playable files with their streams, subtitles and whether they can be served as HLS.",
    params: Imdb,
    output: v.array(MediaFile),
  },
  deleteEpisode: {
    method: "DELETE",
    path: "/api/items/:imdb/episodes/:key",
    scope: "library:write",
    summary:
      "Delete one episode's video file, its subtitles and the files derived from it. Downloads and follows are not changed.",
    params: v.object({
      imdb: ImdbId,
      key: v.pipe(v.string(), v.regex(/^S\d+E\d+$/, "episode key like S01E02 expected")),
    }),
    output: EpisodeDeleted,
    tool: {
      name: "delete_episode",
      title: "Delete an episode",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
  },
  deleteSeason: {
    method: "DELETE",
    path: "/api/items/:imdb/seasons/:n",
    scope: "library:write",
    summary:
      "Delete one season of a series: its episode files and the downloads bringing that season or its episodes; a download of the whole show is kept. Follows stay but stop fetching the season.",
    params: v.object({
      imdb: ImdbId,
      n: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999), v.description("The season number.")),
    }),
    output: SeasonDeleted,
    tool: {
      name: "delete_season",
      title: "Delete a season",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
  },
  locate: {
    method: "GET",
    path: "/api/items/:imdb/play",
    scope: "library:read",
    summary: "Where each configured media player would open this title; players that do not know it are left out.",
    params: Imdb,
    output: v.array(PlayLink),
  },
  findReleases: {
    method: "GET",
    path: "/api/items/:imdb/candidates",
    scope: "library:read",
    summary:
      "Search the indexers for releases of a title, or of one season or episode, scored against a quality profile; a rejected one says why. Pick one for add_download by its info hash or title.",
    params: Imdb,
    query: CandidatesQuery,
    output: Candidates,
    tool: {
      name: "find_releases",
      title: "Find releases",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
  },
  listLibrary: {
    method: "GET",
    path: "/api/library",
    scope: "library:read",
    summary:
      "The titles with files under the library roots, by folder name, a page at a time (`limit`, `offset`, out of `total`): what a card shows of each, its subtitle and indexing state, and a summary of its files once the background scan has read them. get_title has the rest.",
    query: PageQuery,
    output: LibraryPage,
    tool: {
      name: "list_library",
      title: "List the library",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
  },
  planOrganize: {
    method: "GET",
    path: "/api/library/organize",
    scope: "library:write",
    summary:
      "What organizing the library roots would do, moving nothing: every top-level folder or loose file in each root (or only `kind`'s, or one `root`), matched against the metadata providers, with the moves into the naming layout, the candidates when the match is not confident, and conflicts with files already in the library.",
    query: OrganizeQuery,
    output: v.array(OrganizeProposal),
  },
  applyOrganize: {
    method: "POST",
    path: "/api/library/organize",
    scope: "library:write",
    summary:
      "Organize the accepted entries: each is planned again, pinned to the title chosen for it if any, and moved within its own root when the match is confident. Progress is sent on /events as `organize`; conflicts are left alone. One apply runs at a time: another while it does is refused with 409.",
    body: OrganizeRequest,
    output: OrganizeResult,
  },
  listIndexers: {
    method: "GET",
    path: "/api/indexers",
    scope: "settings:read",
    summary:
      "Every indexer, from config.toml or added here, with its last test in this daemon process. API keys are left out.",
    output: v.array(IndexerView),
  },
  saveIndexer: {
    method: "POST",
    path: "/api/indexers",
    scope: "settings:write",
    summary: "Add or replace an indexer managed here, and test it.",
    body: IndexerSave,
    output: IndexerView,
  },
  exportIndexers: {
    method: "GET",
    path: "/api/indexers/export",
    scope: "settings:write",
    summary: "Every indexer as a line of text, for importing elsewhere. The one answer with their API keys in it.",
    output: IndexerExport,
  },
  importIndexers: {
    method: "POST",
    path: "/api/indexers/import",
    scope: "settings:write",
    summary:
      "Add indexers from lines of text, each a search URL or a Torznab URL with its API key. Every one is asked once to find out its format; those that work are saved, the rest say why not.",
    body: IndexerImport,
    output: v.array(IndexerImported),
  },
  testIndexer: {
    method: "POST",
    path: "/api/indexers/test",
    scope: "settings:write",
    summary: "Test an indexer form not yet saved, or a saved indexer by name.",
    body: IndexerTest,
    output: Check,
  },
  updateIndexer: {
    method: "PATCH",
    path: "/api/indexers/:name",
    scope: "settings:write",
    summary: "Enable, disable or change an indexer managed here.",
    params: v.object({ name: v.string() }),
    body: IndexerPatch,
    output: IndexerView,
  },
  deleteIndexer: {
    method: "DELETE",
    path: "/api/indexers/:name",
    scope: "settings:write",
    summary: "Remove an indexer managed here.",
    params: v.object({ name: v.string() }),
    output: Deletion,
  },
  getSettings: {
    method: "GET",
    path: "/api/settings",
    scope: "settings:read",
    summary:
      "Every key of config.toml without a route of its own: its value, where it is set, whether that locks it here, and whether a change waits for a restart. Secrets say only whether they are set.",
    output: SettingsView,
  },
  setSettings: {
    method: "PATCH",
    path: "/api/settings",
    scope: "settings:write",
    summary:
      "Save settings by key, all of them or none; null goes back to the default. Refused where the environment or config.toml sets one, and for a value the daemon could not start with. A new OpenID provider is asked first, unless `unchecked`.",
    query: v.object({ unchecked: v.optional(v.boolean()) }),
    body: SettingsPatch,
    output: SettingsView,
  },
  getTrackers: {
    method: "GET",
    path: "/api/settings/trackers",
    scope: "settings:read",
    summary:
      "The trackers in the magnet links a custom indexer naming none of its own builds, and whether the list comes from config.toml or from here.",
    output: TrackersView,
  },
  setTrackers: {
    method: "PUT",
    path: "/api/settings/trackers",
    scope: "settings:write",
    summary: "Replace the default tracker list; an empty one clears it. Refused while config.toml sets it.",
    body: TrackersRequest,
    output: TrackersView,
  },
  getClients: {
    method: "GET",
    path: "/api/settings/clients",
    scope: "settings:read",
    summary: "The external torrent client; with none saved the builtin one takes everything.",
    output: ClientsView,
  },
  setClients: {
    method: "PUT",
    path: "/api/settings/clients",
    scope: "settings:write",
    summary: "Save the external torrent client; one that cannot be reached is refused.",
    body: ClientsRequest,
    output: ClientsView,
  },
  clearClients: {
    method: "DELETE",
    path: "/api/settings/clients",
    scope: "settings:write",
    summary: "Forget the external torrent client; the builtin one takes everything.",
    output: ClientsView,
  },
  getQuality: {
    method: "GET",
    path: "/api/settings/quality",
    scope: "settings:read",
    summary: "The quality profiles, builtin, from config.toml and added here, and the default.",
    output: QualityView,
  },
  setQuality: {
    method: "PUT",
    path: "/api/settings/quality",
    scope: "settings:write",
    summary: "Save the quality profiles and default managed here.",
    body: QualityOverlay,
    output: QualityView,
  },
  getPlayback: {
    method: "GET",
    path: "/api/settings/playback",
    scope: "library:read",
    summary: "Whether titles may be played while they download.",
    output: PlaybackView,
  },
  setPlayback: {
    method: "PUT",
    path: "/api/settings/playback",
    scope: "settings:write",
    summary: "Turn playing while downloading on or off.",
    body: PlaybackOverlay,
    output: PlaybackView,
  },
  getLibraryRoots: {
    method: "GET",
    path: "/api/settings/library",
    scope: "settings:read",
    summary: "The movie and series folders, where each list comes from, and how much room each folder has.",
    output: LibraryView,
  },
  setLibraryRoots: {
    method: "PUT",
    path: "/api/settings/library",
    scope: "settings:write",
    summary:
      "Set the movie or series folders, created when missing; refused where the environment or config.toml sets them.",
    body: LibraryOverlay,
    output: LibraryView,
  },
  listDirs: {
    method: "GET",
    path: "/api/settings/library/dirs",
    scope: "settings:write",
    summary: "Folders on the daemon's host that match a path being typed, for the folder picker.",
    query: DirsQuery,
    output: DirsView,
  },
  health: {
    method: "GET",
    path: "/api/health",
    scope: "settings:read",
    summary:
      "This instance and its local checks; with `remote`, every configured service is called too. `only` calls one service that has a key (tmdb, subdl, jellyfin, …) and checks nothing else.",
    query: v.object({ remote: v.optional(v.boolean()), only: v.optional(v.string()) }),
    output: HealthReport,
  },
  me: {
    method: "GET",
    path: "/api/me",
    scope: "account",
    summary: "The signed-in user's name and role.",
    output: Me,
  },
  getProvider: {
    method: "GET",
    path: "/api/me/provider",
    scope: "account",
    summary: "Whether the signed-in user can sign in at the OpenID provider, and whether they could link or unlink it.",
    output: ProviderLink,
  },
  getPrefs: {
    method: "GET",
    path: "/api/me/prefs",
    scope: "account",
    summary: "The signed-in user's own choices: subtitle and audio languages, SDH, rating sources.",
    output: UserPrefs,
  },
  updatePrefs: {
    method: "PATCH",
    path: "/api/me/prefs",
    scope: "account",
    summary: "Change some of the signed-in user's choices; keys left out stay as they were.",
    body: PrefsPatch,
    output: UserPrefs,
  },
  listDevices: {
    method: "GET",
    path: "/api/me/devices",
    scope: "account",
    summary: "The TVs signed in as this user.",
    output: v.array(DeviceSessionView),
  },
  revokeDevice: {
    method: "DELETE",
    path: "/api/me/devices/:family",
    scope: "account",
    summary: "Sign a TV out, at once.",
    params: v.object({ family: v.string() }),
    output: v.object({ ok: v.literal(true) }),
  },
  listApps: {
    method: "GET",
    path: "/api/me/apps",
    scope: "account",
    summary: "The apps outside Skoop this user let use their account, with what each reaches and may do.",
    output: v.array(AppGrantView),
  },
  revokeApp: {
    method: "DELETE",
    path: "/api/me/apps",
    scope: "account",
    summary: "Take an app's access away: every token it holds stops working at once.",
    query: AppQuery,
    output: v.object({ ok: v.literal(true) }),
  },
  listUsers: {
    method: "GET",
    path: "/api/users",
    scope: "users:read",
    summary: "Every user and their role.",
    output: v.array(UserView),
  },
  createUser: {
    method: "POST",
    path: "/api/users",
    scope: "users:write",
    summary: "Add a user with a role and password.",
    body: NewUser,
    output: UserView,
  },
  updateUser: {
    method: "PATCH",
    path: "/api/users/:id",
    scope: "users:write",
    summary: "Rename a user or change their role or password; the last owner cannot be demoted.",
    params: Id,
    body: UserPatch,
    output: UserView,
  },
  deleteUser: {
    method: "DELETE",
    path: "/api/users/:id",
    scope: "users:write",
    summary: "Delete a user; the last owner cannot be.",
    params: Id,
    output: Deletion,
  },
  listUserApps: {
    method: "GET",
    path: "/api/users/:id/apps",
    scope: "users:read",
    summary: "The apps outside Skoop a user let use their account.",
    params: Id,
    output: v.array(AppGrantView),
  },
  revokeUserApp: {
    method: "DELETE",
    path: "/api/users/:id/apps",
    scope: "users:write",
    summary: "Take an app's access to a user's account away, as they could themselves.",
    params: Id,
    query: AppQuery,
    output: v.object({ ok: v.literal(true) }),
  },
  watchState: {
    method: "GET",
    path: "/api/watch",
    scope: "watch",
    summary: "The signed-in user's progress in each file, the next episode of each show, and Continue watching.",
    output: WatchState,
  },
  markTitle: {
    method: "PUT",
    path: "/api/watch/:imdb",
    scope: "watch",
    summary:
      "Mark every file of a title on disk, or of one season, watched or not; or take the title off Continue watching.",
    params: Imdb,
    body: WatchMark,
    output: Done,
  },
  reportWatch: {
    method: "PUT",
    path: "/api/watch/:imdb/:key",
    scope: "watch",
    summary: "Report a position in a file, which the daemon reads as progress or done, or mark the file watched.",
    params: File,
    body: WatchReport,
    output: Done,
  },
  playbackEvent: {
    method: "POST",
    path: "/api/playback/:imdb/:key",
    scope: "watch",
    summary: "Log what a player saw while playing a file, beside the requests it made.",
    params: File,
    body: PlaybackEvent,
    output: Done,
  },
  castState: {
    method: "GET",
    path: "/api/cast",
    scope: "media:read",
    summary: "The Cast devices on the network and their sessions; the network is asked again unless it was just asked.",
    output: CastState,
  },
  castLoad: {
    method: "POST",
    path: "/api/cast/:device/load",
    scope: "media:read",
    summary: "Play a path this daemon serves on a Cast device.",
    params: v.object({ device: v.string() }),
    body: CastLoad,
    output: CastSession,
  },
  castCommand: {
    method: "POST",
    path: "/api/cast/:device",
    scope: "media:read",
    summary: "Play, pause, stop, seek or change subtitles on a Cast device.",
    params: v.object({ device: v.string() }),
    body: CastCommand,
    output: CastState,
  },
  telemetry: {
    method: "GET",
    path: "/api/telemetry",
    scope: "account",
    summary: "Whether the web app exports its telemetry through the daemon, and the attributes to tag it with.",
    output: TelemetryView,
  },
} as const satisfies Record<string, Op>;
export type Ops = typeof ops;
// What an MCP client asks for: every scope some tool needs, none it does not.
export const toolScopes = SCOPES.filter((s) => Object.values(ops).some((op: Op) => op.tool && op.scope === s));
