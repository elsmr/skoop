import * as v from "valibot";
import { type ImdbId as Id, isImdbId } from "./ids";

export const KINDS = ["movie", "series"] as const;
export const Kind = v.picklist(KINDS);
export type Kind = v.InferOutput<typeof Kind>;
export const isKind = (s: string): s is Kind => KINDS.some((k) => k === s);

export { isImdbId } from "./ids";
export type ImdbId = Id;
// The regex is what JSON Schema shows; the custom check gives the type.
export const ImdbId = v.pipe(
  v.string(),
  v.regex(/^tt\d+$/, "expected ttNNNNNNN"),
  v.description("An IMDb id, like tt0111161."),
  v.custom<Id>((x) => typeof x === "string" && isImdbId(x)),
);

// Days and moments stay the ISO strings the wire carries, so a client's types
// are the contract's. Code that computes with one parses it there; instants
// never compare as strings ("…00Z" sorts after "…00.5Z").
//
// A calendar day ("2026-09-14"): what release and air dates are.
export const PlainDate = v.pipe(v.string(), v.isoDate());
// For provider fields that may hold anything: undefined instead of a Failure.
export const plainDate = (s: string | undefined): string | undefined => {
  if (s === undefined) return undefined;
  const r = v.safeParse(PlainDate, s);
  return r.success ? r.output : undefined;
};
export const Instant = v.pipe(v.string(), v.isoTimestamp());
// Whole numbers (years, counts, indexes) say so, so a typed client holds
// them as integers; byte sizes run past 32 bits.
export const int = v.pipe(v.number(), v.integer());
export const bytes = v.pipe(v.number(), v.safeInteger());

export const ROLES = ["viewer", "manager", "owner"] as const;
export type Role = (typeof ROLES)[number];
// Permissions are OAuth scopes (RFC 6749 §3.3); a role is a named bundle of
// them (core auth.ts). Every API operation and MCP tool names the one it needs.
export const SCOPES = [
  "library:read",
  "media:read",
  "account",
  "watch",
  "downloads:write",
  "follows:write",
  "library:write",
  "users:read",
  "users:write",
  "settings:read",
  "settings:write",
  // Builtin torrent RPC between Skoop processes; no role grants it.
  "torrents",
] as const;
// `Scope` is taken by follows; this is the OAuth one.
export type AuthScope = (typeof SCOPES)[number];
// RFC 8707 resources under this server's origin a token can be for: the MCP
// endpoint and the HTTP API. The origin itself stands for both.
export const RESOURCES = ["mcp", "api"] as const;
export type Resource = (typeof RESOURCES)[number];
// How the consent page puts the scopes a person can grant in front of them;
// each such scope (all but `torrents`) is in exactly one group.
export const SCOPE_GROUPS = [
  { name: "library", scopes: ["library:read", "library:write"] },
  { name: "downloads", scopes: ["downloads:write"] },
  { name: "follows", scopes: ["follows:write"] },
  { name: "watching", scopes: ["watch", "media:read"] },
  { name: "account", scopes: ["account"] },
  { name: "administration", scopes: ["users:read", "users:write", "settings:read", "settings:write"] },
] as const satisfies readonly { name: string; scopes: readonly AuthScope[] }[];
// Account names: what fits in a URL, a shell and a login field without quoting.
export const USER_NAME = /^[\w.-]+$/;
export const USER_NAME_MAX = 64;
export const PASSWORD_MIN = 8;

// ---- release names ---------------------------------------------------------

// Best first.
export const RESOLUTIONS = ["2160p", "1440p", "1080p", "720p", "480p"] as const;
export const Resolution = v.picklist(RESOLUTIONS);
export type Resolution = v.InferOutput<typeof Resolution>;
// What a quality profile may prefer; a cam is never preferred, only recognised.
export const PREFERRED_SOURCES = ["remux", "bluray", "web", "hdtv", "dvd"] as const;
export const SOURCES = [...PREFERRED_SOURCES, "cam"] as const;
export const Source = v.picklist(SOURCES);
export type Source = v.InferOutput<typeof Source>;
// dv+hdr: Dolby Vision with an HDR10 base layer (plays everywhere); dv: DV
// only (green/purple on non-DV displays); hdr: HDR10/HDR10+/HLG.
export const HDRS = ["dv+hdr", "hdr", "sdr", "dv"] as const;
export const Hdr = v.picklist(HDRS);
export type Hdr = v.InferOutput<typeof Hdr>;
export const CODECS = ["x265", "x264", "av1"] as const;
export const Codec = v.picklist(CODECS);
export type Codec = v.InferOutput<typeof Codec>;

// What a release name says about itself.
export const Parsed = v.object({
  type: v.picklist(["movie", "episode", "season-pack", "unknown"]),
  title: v.string(),
  year: v.optional(v.number()),
  season: v.optional(v.number()),
  episodes: v.array(v.number()),
  resolution: v.optional(Resolution),
  source: v.optional(Source),
  codec: v.optional(Codec),
  hdr: Hdr,
  // ISO 639-1 codes found in the name; "multi" for MULTi/DUAL. Empty means
  // untagged, i.e. the original language.
  audio: v.array(v.string()),
  proper: v.boolean(),
  group: v.optional(v.string()),
});
export type Parsed = v.InferOutput<typeof Parsed>;

// ---- titles ----------------------------------------------------------------

export const MediaItem = v.object({
  imdbId: ImdbId,
  kind: Kind,
  title: v.string(),
  year: v.optional(int),
  runtimeMin: v.optional(int),
  ids: v.object({ tmdb: v.optional(v.number()), tvdb: v.optional(v.number()), tvmaze: v.optional(v.number()) }),
  overview: v.optional(v.string()),
  // The one-liner under the title; only some providers have it.
  tagline: v.optional(v.string()),
  // The portrait poster and the landscape backdrop. A provider hands these
  // over as absolute URLs; the row is saved with the names of our copies
  // (adapters/images.ts), so a stored item never carries a provider URL.
  poster: v.optional(v.string()),
  backdrop: v.optional(v.string()),
  // Landscape art with the title lettered into it, for a card that carries
  // no caption; the backdrop is the textless one.
  thumb: v.optional(v.string()),
  // Provider genre names, normalised (vocabulary/parse.ts genres); original language, ISO 639-1.
  genres: v.optional(v.array(v.string())),
  language: v.optional(v.string()),
  // Top-billed names, in billing order.
  cast: v.optional(v.array(v.string())),
  directors: v.optional(v.array(v.string())),
  // 0–10 for imdb and tmdb, 0–100 for rottenTomatoes; each from the provider that has it.
  ratings: v.optional(
    v.object({ imdb: v.optional(v.number()), rottenTomatoes: v.optional(v.number()), tmdb: v.optional(v.number()) }),
  ),
  // Series: whether more episodes can come. Movies: when a real copy can
  // exist; anything before `digital ?? physical` is a cam.
  status: v.optional(v.picklist(["continuing", "ended"])),
  released: v.optional(
    v.object({ theatrical: v.optional(PlainDate), digital: v.optional(PlainDate), physical: v.optional(PlainDate) }),
  ),
});
export type MediaItem = v.InferOutput<typeof MediaItem>;

export const Episode = v.object({
  season: int,
  episode: int,
  title: v.optional(v.string()),
  aired: v.optional(PlainDate),
  runtimeMin: v.optional(int),
  // Provider's episode still, 0–10 score, and synopsis, when it has them.
  still: v.optional(v.string()),
  rating: v.optional(v.number()),
  overview: v.optional(v.string()),
});
export type Episode = v.InferOutput<typeof Episode>;

// A title the library holds, by the `[imdbid-…]` tag on its folder.
export const LibraryEntry = v.object({
  imdbId: ImdbId,
  kind: Kind,
  folder: v.string(),
  addedAt: v.optional(v.string()),
});
export type LibraryEntry = v.InferOutput<typeof LibraryEntry>;

// ---- downloads -------------------------------------------------------------

export const Release = v.object({
  indexer: v.string(),
  title: v.string(),
  sizeBytes: v.optional(v.number()),
  seeders: v.optional(v.number()),
  magnet: v.optional(v.string()),
  url: v.optional(v.string()),
  infoHash: v.optional(v.string()),
});
export type Release = v.InferOutput<typeof Release>;

export const Scored = v.object({
  release: Release,
  parsed: Parsed,
  score: v.number(),
  mbps: v.optional(v.number()),
  rejected: v.optional(v.string()),
  reasons: v.array(v.string()),
});
export type Scored = v.InferOutput<typeof Scored>;

// One indexer's answer to a search: how many releases, or why none.
export const SearchOutcome = v.object({ indexer: v.string(), releases: v.number(), error: v.optional(v.string()) });
export type SearchOutcome = v.InferOutput<typeof SearchOutcome>;

export const DOWNLOAD_STATES = ["downloading", "imported", "done", "failed"] as const;
export const DownloadState = v.picklist(DOWNLOAD_STATES);
export type DownloadState = v.InferOutput<typeof DownloadState>;

export const TorrentFile = v.object({
  // Relative to the torrent's downloadDir, as import takes it.
  path: v.string(),
  bytes: v.number(),
  // Verified bytes; a file is complete when this reaches `bytes`.
  doneBytes: v.number(),
  // The episode the file holds; the daemon fills it in, a client never does.
  key: v.optional(v.string()),
  // Where it went in the library, when it was renamed there and is shared from there.
  movedTo: v.optional(v.string()),
});
export type TorrentFile = v.InferOutput<typeof TorrentFile>;

export const Torrent = v.object({
  clientId: v.string(),
  name: v.string(),
  hash: v.string(),
  progress: v.number(),
  // bytes per second, when the client reports it
  rateDown: v.optional(v.number()),
  sizeBytes: v.optional(v.number()),
  ratio: v.number(),
  downloaded: v.boolean(),
  seeded: v.boolean(),
  paused: v.optional(v.boolean()),
  // Handed to the client, which has no metadata for it yet.
  queued: v.optional(v.boolean()),
  // The drive it downloads to is not connected; it goes on when that is back.
  driveGone: v.optional(v.boolean()),
  downloadDir: v.string(),
  // Empty until the client has the metadata.
  files: v.array(TorrentFile),
});
export type Torrent = v.InferOutput<typeof Torrent>;

// Who a torrent talks to. Clients differ in what they report, so all but the
// address and URL are optional.
export const Swarm = v.object({
  peers: v.array(
    v.object({
      addr: v.string(),
      client: v.optional(v.string()),
      downloadedBytes: v.optional(v.number()),
      rateDown: v.optional(v.number()),
      rateUp: v.optional(v.number()),
      progress: v.optional(v.number()),
    }),
  ),
  trackers: v.array(v.object({ url: v.string(), status: v.optional(v.string()), peers: v.optional(v.number()) })),
});
export type Swarm = v.InferOutput<typeof Swarm>;

export const HOOK_EVENTS = ["downloaded", "seeded"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];
export const isHookEvent = (s: string): s is HookEvent => HOOK_EVENTS.some((e) => e === s);

// ---- persisted rows --------------------------------------------------------
// The shapes db/schema.ts stores. Its tables are checked against these, so a
// column change that is not made here fails to compile.

export const Download = v.object({
  id: v.number(),
  imdbId: ImdbId,
  episodeKey: v.nullable(v.string()),
  state: DownloadState,
  release: Release,
  client: v.string(),
  clientId: v.string(),
  paths: v.array(v.string()),
  // The most bytes a pass has seen, and when it first saw them; null until
  // the first, so a download that never starts is timed from `createdAt`.
  progressBytes: v.number(),
  progressAt: v.nullable(Instant),
  // Where the client was told to download it; null for the client's own default.
  downloadDir: v.nullable(v.string()),
  createdAt: Instant,
  updatedAt: Instant,
});
export type Download = v.InferOutput<typeof Download>;

export const Event = v.object({
  id: v.number(),
  ts: Instant,
  downloadId: v.nullable(v.number()),
  type: v.string(),
  payload: v.record(v.string(), v.unknown()),
});
export type Event = v.InferOutput<typeof Event>;

// What asked for a batch of enrichments: a download's import, `skoop library enrich` (or
// its API route), or the player meeting a file it cannot play yet.
export const RUN_KINDS = ["import", "manual", "reindex"] as const;
export const RunKind = v.picklist(RUN_KINDS);
export type RunKind = v.InferOutput<typeof RunKind>;

export const EnrichmentRun = v.object({
  id: v.number(),
  kind: RunKind,
  label: v.string(),
  downloadId: v.nullable(v.number()),
  createdAt: Instant,
});
export type EnrichmentRun = v.InferOutput<typeof EnrichmentRun>;

export const ENRICHMENT_STATES = ["pending", "done", "skipped", "failed"] as const;
export const EnrichmentState = v.picklist(ENRICHMENT_STATES);
export type EnrichmentState = v.InferOutput<typeof EnrichmentState>;

export const Enrichment = v.object({
  id: v.number(),
  downloadId: v.nullable(v.number()),
  runId: v.number(),
  enricher: v.string(),
  path: v.string(),
  originalName: v.string(),
  releaseName: v.string(),
  imdbId: ImdbId,
  episodeKey: v.nullable(v.string()),
  state: EnrichmentState,
  attempts: v.number(),
  nextAt: Instant,
  lastError: v.nullable(v.string()),
  durationMs: v.nullable(v.number()),
  createdAt: Instant,
  updatedAt: Instant,
});
export type Enrichment = v.InferOutput<typeof Enrichment>;

export const FOLLOW_STATES = ["active", "paused", "done"] as const;
export const FollowState = v.picklist(FOLLOW_STATES);
export type FollowState = v.InferOutput<typeof FollowState>;

export const Follow = v.object({
  id: v.number(),
  imdbId: ImdbId,
  scope: v.string(),
  since: v.nullable(PlainDate),
  quality: v.nullable(v.string()),
  client: v.nullable(v.string()),
  state: FollowState,
  // Seasons deleted from the library while this follow covered them: not fetched again.
  skip: v.array(int),
  releasableAt: v.nullable(PlainDate),
  nextAt: Instant,
  wantingSince: v.nullable(Instant),
  lastCheckedAt: v.nullable(Instant),
  lastFoundAt: v.nullable(Instant),
  lastError: v.nullable(v.string()),
  createdAt: Instant,
  updatedAt: Instant,
});
export type Follow = v.InferOutput<typeof Follow>;

// ---- enrichment ------------------------------------------------------------

// One enrichment request's progress, read off its rows.
export const RunView = v.object({
  id: v.number(),
  kind: RunKind,
  label: v.string(),
  downloadId: v.nullable(v.number()),
  createdAt: v.string(),
  // Newest row change: when a finished run finished.
  updatedAt: v.string(),
  total: v.number(),
  // done or skipped (the file already had it).
  done: v.number(),
  failed: v.number(),
  pending: v.number(),
  waiting: v.number(),
  running: v.array(v.object({ enricher: v.string(), name: v.string(), ratio: v.optional(v.number()) })),
  failures: v.array(v.object({ enricher: v.string(), name: v.string(), error: v.optional(v.string()) })),
  // Absent until there is a settled row of every enricher still to run,
  // here or anywhere in the library.
  etaMs: v.optional(v.number()),
});
export type RunView = v.InferOutput<typeof RunView>;

// A file an enrichment request could not make a row for, and why.
export const Skipped = v.object({ path: v.string(), reason: v.string() });
export type Skipped = v.InferOutput<typeof Skipped>;

// ---- doctor ----------------------------------------------------------------

// Doctor's sections, in the order the pipeline runs: what must hold before
// anything else, then finding, fetching, filing and finally serving media.
export const GROUPS = ["setup", "find", "download", "library", "media"] as const;
export type Group = (typeof GROUPS)[number];

// "warn" is truthy on purpose: it never fails doctor/init, only colors differently.
// `required`: `download` cannot work until this passes; everything else is optional.
export const Check = v.object({
  name: v.string(),
  ok: v.union([v.boolean(), v.literal("warn")]),
  detail: v.optional(v.string()),
  group: v.optional(v.picklist(GROUPS)),
  required: v.optional(v.boolean()),
  // Names what is wrong, for a client that words it itself; `params` are its blanks.
  code: v.optional(v.string()),
  params: v.optional(v.record(v.string(), v.union([v.string(), v.number()]))),
});
export type Check = v.InferOutput<typeof Check>;

// ---- users -----------------------------------------------------------------

// What a signed-in user asked the daemon for, beyond the server config.
// `languages`: subtitle languages to fetch (ISO 639-1), in order of
// preference; the web app seeds it from the browser's. `sdh`: fetch
// subtitles for the hard of hearing (SDH) rather than plain ones. Unset
// follows the config default. `audio`: audio languages the player prefers,
// in order; the daemon does not act on it, it only keeps it for the user.
// `ratings`: which rating sources the web app shows, in order of preference;
// posters get the first two a title has. Unset shows all.
const Languages = v.array(v.pipe(v.string(), v.regex(/^[a-z]{2}$/)));
const RATING_SOURCES = ["imdb", "rottenTomatoes", "tmdb"] as const;
export type RatingSource = (typeof RATING_SOURCES)[number];
export const UserPrefs = v.object({
  languages: v.optional(Languages),
  audio: v.optional(Languages),
  sdh: v.optional(v.boolean()),
  ratings: v.optional(v.array(v.picklist(RATING_SOURCES))),
});
export type UserPrefs = v.InferOutput<typeof UserPrefs>;

// What can keep someone turned off: an owner here, their groups at the sign-in
// provider, or that provider itself (SCIM). Each takes back only its own.
export const OFF_REASONS = ["owner", "groups", "provider"] as const;
export type OffReason = (typeof OFF_REASONS)[number];

// What a TV says about itself when it asks to sign in (extra fields on RFC
// 8628's request). `id` is minted once per install so a re-pair replaces the
// old entry; `name` is what the person calls it, `model` what the maker does.
// All of it is the device's word, shown as text and never trusted for more.
export const DEVICE_NAME_MAX = 64;
export const Device = v.object({
  id: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(DEVICE_NAME_MAX)),
  model: v.optional(v.pipe(v.string(), v.maxLength(DEVICE_NAME_MAX))),
});
export type Device = v.InferOutput<typeof Device>;

// ---- media files -----------------------------------------------------------

// A schema, not just a type: probe results are cached on disk and read back.
export const Stream = v.object({
  index: int,
  type: v.picklist(["video", "audio", "subtitle"]),
  codec: v.string(),
  profile: v.optional(v.string()),
  level: v.optional(v.number()),
  pixFmt: v.optional(v.string()),
  width: v.optional(int),
  height: v.optional(int),
  // Video: how it is mastered. PQ transfer is HDR10 (or DV on top of it).
  hdr: v.optional(v.picklist(["hdr10", "hlg", "dv"])),
  // Video, DV only: the Dolby Vision profile and what the base layer is on
  // its own (dv_bl_signal_compatibility_id: 0 none, 1 HDR10, 2 SDR, 4 HLG,
  // 6 HDR10 with EL). Absent in probes cached before it was recorded.
  dv: v.optional(v.object({ profile: v.number(), compat: v.number() })),
  channels: v.optional(int),
  lang: v.optional(v.string()),
  title: v.optional(v.string()),
  default: v.boolean(),
  forced: v.boolean(),
  // Subtitle: for the hard of hearing, by disposition or title. Absent in
  // probes cached before it was recorded.
  sdh: v.optional(v.boolean()),
});
export type Stream = v.InferOutput<typeof Stream>;
export const isSdh = (s: Pick<Stream, "sdh" | "title">) => s.sdh ?? /sdh|hearing/i.test(s.title ?? "");
export const MediaInfo = v.object({ duration: v.optional(v.number()), streams: v.array(Stream) });
export type MediaInfo = v.InferOutput<typeof MediaInfo>;
// Presentation time of every keyframe, ascending, and the offset the remux
// adds to every timestamp so the first frame's decode time is not negative. Written next to the file by the keyframes
// enricher; the daemon lays HLS segments out from it.
export const Keyframes = v.object({
  offset: v.number(),
  times: v.array(v.number()),
  // Byte offset of the Matroska Cluster holding each keyframe, one per time.
  // Only the index of a file still downloading carries it, to tell which
  // segments' bytes are on disk; the sidecar leaves it out.
  positions: v.optional(v.array(v.number())),
  // The file this describes; a replaced file with the same name reads as unindexed.
  size: v.number(),
  mtimeMs: v.number(),
});
export type Keyframes = v.InferOutput<typeof Keyframes>;

// A stretch the viewer may want to jump over. `end` is open for credits that
// run to the end of the file. `confirmed` is true when it was measured on
// this file (its chapters, or audio it shares with a sibling episode); a
// crowd-sourced time is only confirmed once a cut is found near it.
export const Skip = v.object({
  kind: v.picklist(["intro", "credits"]),
  start: v.number(),
  end: v.optional(v.number()),
  source: v.picklist(["chapter", "fingerprint", "crowd"]),
  confirmed: v.boolean(),
});
export type Skip = v.InferOutput<typeof Skip>;
export const Skips = v.object({
  skips: v.array(Skip),
  size: v.number(),
  mtimeMs: v.number(),
});
export type Skips = v.InferOutput<typeof Skips>;
