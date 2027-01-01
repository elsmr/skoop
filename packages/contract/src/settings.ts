// Settings that live both in config.toml and in the database (set from the
// web app), and the views of which one is in force.
import * as v from "valibot";
import { CODECS, HDRS, Kind, PREFERRED_SOURCES, RESOLUTIONS } from "./domain";

// Descriptions double as editor hover text: schema/config.json is generated
// from ConfigSchema (bun run schema) and referenced by `#:schema` in config.toml.
export const doc = <T extends v.GenericSchema>(schema: T, text: string) => v.pipe(schema, v.description(text));

const window = doc(
  v.partial(v.strictObject({ min: v.number(), max: v.number() })),
  "Bitrate window in Mbps for one resolution; releases outside it are rejected, higher inside it scores more.",
);

// One layer of a quality profile; see vocabulary/quality.ts for semantics.
export const ProfileLayer = v.partial(
  v.strictObject({
    label: doc(v.string(), "Name shown where a profile is chosen (web UI); defaults to the key."),
    base: doc(
      v.string(),
      "Profile this one starts from: compact, uhd, uhd-sdr, uhd-compact, hd, 720p, or another of yours. Without it, a profile named like a built-in one starts from that, any other from uhd.",
    ),
    resolutions: doc(
      v.array(v.picklist(RESOLUTIONS)),
      "Preference order, best first (100 points per step). A resolution not listed is rejected.",
    ),
    hdr: doc(
      v.array(v.picklist(HDRS)),
      "Preference order (20 per step). dv+hdr = Dolby Vision with HDR10 fallback, dv = DV only (wrong colours on non-DV displays), hdr = HDR10/HDR10+/HLG. Not listed = rejected.",
    ),
    sources: doc(
      v.array(v.picklist(PREFERRED_SOURCES)),
      "Preference order (30 per step). A release with no recognisable source gets no bonus but is not rejected.",
    ),
    codecs: doc(v.array(v.picklist(CODECS)), "Preference order (10 per step). Not listed = rejected."),
    audio: doc(
      v.array(v.string()),
      'Wanted audio languages as ISO 639-1 codes, e.g. ["en", "nl"]. Tagged releases with one of them (or MULTi) score +40; tagged with none -100; untagged releases are the original language and neutral.',
    ),
    reject: doc(v.array(v.string()), "Words that reject a release outright when they appear as a token in its name."),
    min_seeders: doc(
      v.number(),
      "Releases with fewer seeders are rejected; one whose indexer gives no count is not, but ranks lower.",
    ),
    bitrate: doc(v.record(v.picklist(RESOLUTIONS), window), "Per-resolution bitrate windows in Mbps."),
    mb_per_min: doc(
      v.never('mb_per_min is gone: use bitrate = { "1080p" = { min = 2, max = 25 } } in Mbps'),
      'Removed. Use bitrate = { "1080p" = { min = 2, max = 25 } } in Mbps.',
    ),
  }),
);
export type ProfileLayer = v.InferInput<typeof ProfileLayer>;

// Until someone chooses another.
export const DEFAULT_PROFILE = "compact";

// Quality profiles and the default set from the web app; same shapes as
// [quality.profiles.*] and quality.profile. Ids are file-name safe so a profile can
// be typed on the CLI (`get --quality <id>`) as well.
export const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const QualityOverlay = v.object({
  profile: v.optional(v.string()),
  profiles: v.record(v.pipe(v.string(), v.regex(PROFILE_ID, "profile id")), ProfileLayer),
});
export type QualityOverlay = v.InferInput<typeof QualityOverlay>;

export const QUALITY_SOURCES = ["builtin", "config", "web"] as const;
export type QualitySource = (typeof QUALITY_SOURCES)[number];
export const QualityView = v.object({
  default: v.object({ name: v.string(), source: v.picklist([...QUALITY_SOURCES, "default"]) }),
  profiles: v.array(
    v.object({
      id: v.string(),
      label: v.string(),
      source: v.picklist(QUALITY_SOURCES),
      // Whether there is a built-in one of this name, also where `layer` changes it.
      builtin: v.boolean(),
      layer: v.optional(ProfileLayer),
      // Every rule of it, those from its base included; absent when its base loops.
      rules: v.optional(ProfileLayer),
    }),
  ),
  // The keys config.toml sets over every profile: "audio", "movie".
  over: v.array(v.string()),
});
export type QualityView = v.InferOutput<typeof QualityView>;

// An external torrent client, as [clients.transmission] / [clients.qbittorrent].
export const Client = v.strictObject({
  url: doc(v.string(), "RPC / WebUI URL, e.g. http://127.0.0.1:9091"),
  user: v.optional(v.string()),
  pass: v.optional(v.string()),
  download_dir: v.optional(doc(v.string(), "Override the client's download directory as seen from this machine.")),
});

// The external torrent client set from the web app.
export const ClientsOverlay = v.object({ kind: v.picklist(["transmission", "qbittorrent"]), ...Client.entries });
export type ClientsOverlay = v.InferInput<typeof ClientsOverlay>;
// `pass` is never sent back; `pass_saved` says there is one. A save that names
// none keeps it while the address and user stay the same.
export const ClientsView = v.object({
  source: v.picklist(["config", "web", "builtin"]),
  external: v.optional(v.object({ ...ClientsOverlay.entries, pass_saved: v.optional(v.boolean()) })),
});
export type ClientsView = v.InferOutput<typeof ClientsView>;

// Player-side switches set from the web app; same shape as [playback].
export const PlaybackOverlay = v.object({ stream_while_downloading: v.boolean() });
export type PlaybackOverlay = v.InferInput<typeof PlaybackOverlay>;
// A value in config.toml is the operator's word and locks the web toggle;
// otherwise the web overlay applies, and unset is on unless an external
// client is set.
export const PlaybackView = v.object({
  streamWhileDownloading: v.boolean(),
  source: v.picklist(["config", "web", "default"]),
});
export type PlaybackView = v.InferOutput<typeof PlaybackView>;

// A regex, not node:path, as the contract is shared with the web: POSIX `/x`,
// or Windows `C:\x`, `C:/x`, `\\server\share`.
export const AbsolutePath = v.pipe(v.string(), v.trim(), v.regex(/^(\/|[A-Za-z]:[\\/]|\\\\)/, "an absolute path"));
const RootPaths = v.pipe(v.array(AbsolutePath), v.minLength(1, "at least one folder"));
// Library roots set from the web app (PUT /api/settings/library); either kind may be missing.
export const LibraryOverlay = v.partial(v.object({ movies: RootPaths, series: RootPaths }));
export type LibraryOverlay = v.InferInput<typeof LibraryOverlay>;
// Where each library root is in force from. Only "web" and "default" can be
// changed from the web app; env and config.toml are edited where they live.
export const LIBRARY_SOURCES = ["env", "config", "web", "default"] as const;
export type LibrarySource = (typeof LIBRARY_SOURCES)[number];
// A root as its disk answers: not `usable` when missing or read-only, `free` in bytes.
export const LibraryFolder = v.object({ path: v.string(), usable: v.boolean(), free: v.optional(v.number()) });
export type LibraryFolder = v.InferOutput<typeof LibraryFolder>;
// `folders` are the `paths` in the same order; only the HTTP API asks the disks.
export const LibraryRoots = v.object({
  paths: v.array(v.string()),
  source: v.picklist(LIBRARY_SOURCES),
  folders: v.optional(v.array(LibraryFolder)),
});
export const LibraryView = v.object({ movies: LibraryRoots, series: LibraryRoots });
export type LibraryView = v.InferOutput<typeof LibraryView>;

// One key of config.toml by its dotted path ("metadata.tmdb.api_key"), as GET
// /api/settings lists it. What has a route of its own (library, indexers,
// quality profiles, the external client, playback) is not among them.
export const SettingView = v.object({
  key: v.string(),
  // As written in config.toml; absent when nothing is set, and always for a secret.
  value: v.optional(v.unknown()),
  default: v.optional(v.unknown()),
  source: v.picklist(LIBRARY_SOURCES),
  // Set by the environment or config.toml, so not to be changed here; `where`
  // is the variable or the file.
  locked: v.boolean(),
  where: v.optional(v.string()),
  // `set` says whether a secret has a value.
  secret: v.boolean(),
  set: v.boolean(),
  // Read only when the daemon starts; `pending` while a saved change waits for that.
  restart: v.boolean(),
  pending: v.boolean(),
});
export type SettingView = v.InferOutput<typeof SettingView>;
export const SettingsView = v.object({ settings: v.array(SettingView) });
export type SettingsView = v.InferOutput<typeof SettingsView>;
// Values by key, saved together or not at all; null goes back to the default.
export const SettingsPatch = v.record(v.string(), v.unknown());
export type SettingsPatch = v.InferInput<typeof SettingsPatch>;

export const Trackers = v.array(v.pipe(v.string(), v.regex(/^(udp|https?|wss?):\/\/\S+$/, "announce URL")));

// One indexer's settings, as written in config.toml or saved from the web
// (db.indexers stores the same shape).
export const CustomIndexerSchema = v.strictObject({
  url: doc(v.string(), "Search URL; {query} is replaced by the search term, {cat} by the `cat` entry for the kind."),
  format: doc(v.picklist(["json", "rss"]), "Response format."),
  kinds: v.optional(doc(v.array(Kind), "What this site is searched for."), ["movie", "series"]),
  cat: v.optional(
    doc(
      v.strictObject({ movie: v.optional(v.string()), series: v.optional(v.string()) }),
      "Category id per kind, filled into {cat}.",
    ),
  ),
  trackers: v.optional(
    doc(
      v.array(v.string()),
      "Announce URLs added to magnets built from a bare hash. Default: [indexers].trackers, or the list saved in the web app.",
    ),
    [],
  ),
  items: v.optional(doc(v.string(), "json: dot path to the result array. Omit when the body is the array.")),
  title: v.optional(doc(v.string(), "json: dot path within an item; rss: element name. Default: title.")),
  hash: v.optional(doc(v.string(), "Info hash field. At least one of hash, magnet, link is needed.")),
  magnet: v.optional(doc(v.string(), "Magnet URI field. rss default: <link> when it is a magnet.")),
  link: v.optional(doc(v.string(), ".torrent URL field. rss default: <enclosure>, else an http <link>.")),
  size: v.optional(
    doc(v.string(), "Size field: bytes or a '1.5 GiB' string. rss default: <size> or enclosure length."),
  ),
  seeders: v.optional(doc(v.string(), "Seeder count field. rss default: the torznab seeders attribute.")),
});
export const TorznabIndexerSchema = v.strictObject({
  url: doc(v.string(), "Torznab endpoint, e.g. Jackett's /api/v2.0/indexers/all/results/torznab"),
  api_key: v.string(),
});
export type CustomIndexerConfig = v.InferOutput<typeof CustomIndexerSchema>;
export type TorznabIndexerConfig = v.InferOutput<typeof TorznabIndexerSchema>;

// Either kind of indexer, tagged with which one.
export const IndexerSpec = v.variant("kind", [
  v.object({ kind: v.literal("custom"), ...CustomIndexerSchema.entries }),
  v.object({ kind: v.literal("torznab"), ...TorznabIndexerSchema.entries }),
]);
export type IndexerSpec = v.InferOutput<typeof IndexerSpec>;

export const IndexerEntry = v.object({
  name: v.string(),
  source: v.picklist(["config", "web"]),
  enabled: v.boolean(),
  spec: IndexerSpec,
});
export type IndexerEntry = v.InferOutput<typeof IndexerEntry>;
