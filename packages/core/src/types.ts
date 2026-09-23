import * as v from "valibot";
import type { RA } from "./result";

export const KINDS = ["movie", "series"] as const;
export const Kind = v.picklist(KINDS);
export type Kind = v.InferOutput<typeof Kind>;
export const isKind = (s: string): s is Kind => KINDS.some((k) => k === s);

export type ImdbId = `tt${string}`;
export const isImdbId = (s: string): s is ImdbId => /^tt\d+$/.test(s);
export const ImdbId = v.custom<ImdbId>((x) => typeof x === "string" && isImdbId(x), "expected ttNNNNNNN");

// A calendar day ("2026-09-14"): what release and air dates are. Bytes in,
// Temporal.PlainDate out; PlainDate.toJSON() gives the same string back.
export const PlainDate = v.pipe(
  v.string(),
  v.isoDate(),
  v.transform((s) => Temporal.PlainDate.from(s)),
);
// For provider fields that may hold anything: undefined instead of a Failure.
export const plainDate = (s: string | undefined): Temporal.PlainDate | undefined => {
  if (s === undefined) return undefined;
  const r = v.safeParse(PlainDate, s);
  return r.success ? r.output : undefined;
};

export const MediaItem = v.object({
  imdbId: ImdbId,
  kind: Kind,
  title: v.string(),
  year: v.optional(v.number()),
  runtimeMin: v.optional(v.number()),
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

// One thing to fetch: a film, a season, or a single episode of `item`.
export type Want = { item: MediaItem; season?: number; episode?: number };

export type Episode = {
  season: number;
  episode: number;
  title?: string;
  aired?: Temporal.PlainDate;
  runtimeMin?: number;
  // Provider's episode still, 0–10 score, and synopsis, when it has them.
  still?: string;
  rating?: number;
  overview?: string;
};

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

export const DOWNLOAD_STATES = ["downloading", "imported", "done", "failed"] as const;
export const DownloadState = v.picklist(DOWNLOAD_STATES);
export type DownloadState = v.InferOutput<typeof DownloadState>;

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
  downloadDir: v.string(),
  files: v.array(v.string()),
});
export type Torrent = v.InferOutput<typeof Torrent>;

export const HOOK_EVENTS = ["downloaded", "seeded"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];
export const isHookEvent = (s: string): s is HookEvent => HOOK_EVENTS.some((e) => e === s);

// `install` returns what it wrote or configured, for display. `status`
// reports whether the client is pointed at us and, when a script is
// involved, whether the client's user can actually run it.
export type Hook = {
  install(): RA<string[]>;
  uninstall(): RA<void>;
  status(): RA<{ installed: boolean; detail: string; problem?: string }>;
};

// Doctor's sections, in the order the pipeline runs: what must hold before
// anything else, then finding, fetching, filing and finally serving media.
export const GROUPS = ["setup", "find", "download", "library", "media"] as const;
export type Group = (typeof GROUPS)[number];

// "warn" is truthy on purpose: it never fails doctor/init, only colors differently.
// `required`: `download` cannot work until this passes; everything else is optional.
export type Check = { name: string; ok: boolean | "warn"; detail?: string; group?: Group; required?: boolean };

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

export type Downloader = {
  name: string;
  add(release: Release, opts: { seedRatio: number }): RA<string>;
  list(): RA<Torrent[]>;
  remove(clientId: string, deleteData: boolean): RA<void>;
  // Absent where the process cannot reach the client's transfer state (the CLI's half of builtin).
  pause?(clientId: string, paused: boolean): RA<void>;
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
    // Roots the player serves, by skoop's kinds. Several of one kind is
    // allowed; the import picks the root and organizes the rest into it.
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
};

// "retry": nothing to do yet (no subtitles published), try again later.
export type Outcome = { status: "done" | "skipped" | "retry"; note?: string };

// `essential`: the title cannot be played without it, so it runs ahead of
// the rest and its absence is a state the UI shows. `onProgress` is a ratio,
// reported only by enrichers that take long enough to need it.
export type Enricher = {
  name: string;
  essential: boolean;
  apply(t: Target, onProgress?: (ratio: number) => void): RA<Outcome>;
  test(): Promise<Check>;
};

export const ENRICHMENT_STATES = ["pending", "done", "skipped", "failed"] as const;
export const EnrichmentState = v.picklist(ENRICHMENT_STATES);
export type EnrichmentState = v.InferOutput<typeof EnrichmentState>;

// What asked for a batch of enrichments: a download's import, `skoop library enrich` (or
// its API route), or the player meeting a file it cannot play yet.
export const RUN_KINDS = ["import", "manual", "reindex"] as const;
export type RunKind = (typeof RUN_KINDS)[number];

export const FOLLOW_STATES = ["active", "paused", "done"] as const;
export const FollowState = v.picklist(FOLLOW_STATES);
export type FollowState = v.InferOutput<typeof FollowState>;

export type SubtitleQuery = Target & { languages: string[]; hash?: string };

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

// One flavour of subtitle for a file: a language, plain or for the hard of
// hearing (SDH). The two are different files and different wants.
export type SubVariant = { lang: string; sdh: boolean };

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

// A schema, not just a type: probe results are cached on disk and read back.
export const Stream = v.object({
  index: v.number(),
  type: v.picklist(["video", "audio", "subtitle"]),
  codec: v.string(),
  profile: v.optional(v.string()),
  level: v.optional(v.number()),
  pixFmt: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  // Video: how it is mastered. PQ transfer is HDR10 (or DV on top of it).
  hdr: v.optional(v.picklist(["hdr10", "hlg", "dv"])),
  // Video, DV only: the Dolby Vision profile and what the base layer is on
  // its own (dv_bl_signal_compatibility_id: 0 none, 1 HDR10, 2 SDR, 4 HLG,
  // 6 HDR10 with EL). Absent in probes cached before it was recorded.
  dv: v.optional(v.object({ profile: v.number(), compat: v.number() })),
  channels: v.optional(v.number()),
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
};
