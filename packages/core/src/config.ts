import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { attempt, attemptAsync, err, fail, ok, parse, type R, type RA } from "./result";
import { KINDS as HWACCEL_KINDS } from "./plan/hwaccel";
import { Kind } from "./types";

// Descriptions double as editor hover text: schema/config.json is generated
// from this file (bun run schema) and referenced by `#:schema` in config.toml.
const doc = <T extends v.GenericSchema>(schema: T, text: string) => v.pipe(schema, v.description(text));

// Users write plain numbers in the unit the key names; code gets a Duration.
const duration = (unit: "minutes" | "hours" | "days") =>
  v.pipe(
    v.number(),
    v.transform((n) => Temporal.Duration.from({ [unit]: n })),
  );

const window = doc(
  v.partial(v.strictObject({ min: v.number(), max: v.number() })),
  "Bitrate window in Mbps for one resolution; releases outside it are rejected, higher inside it scores more.",
);

const RESOLUTIONS = ["2160p", "1440p", "1080p", "720p", "480p"] as const;
const HDR = ["dv+hdr", "hdr", "sdr", "dv"] as const;
const SOURCES = ["remux", "bluray", "web", "hdtv", "dvd"] as const;
const CODECS = ["x265", "x264", "av1"] as const;

// One layer of a quality profile; see core/quality.ts for semantics.
const profile = v.partial(
  v.strictObject({
    label: doc(v.string(), "Name shown where a profile is chosen (web UI); defaults to the key."),
    base: doc(v.string(), "Profile this one starts from: uhd (default), hd, compact, or another of yours."),
    resolutions: doc(
      v.array(v.picklist(RESOLUTIONS)),
      "Preference order, best first (100 points per step). A resolution not listed is rejected.",
    ),
    hdr: doc(
      v.array(v.picklist(HDR)),
      "Preference order (20 per step). dv+hdr = Dolby Vision with HDR10 fallback, dv = DV only (wrong colours on non-DV displays), hdr = HDR10/HDR10+/HLG. Not listed = rejected.",
    ),
    sources: doc(
      v.array(v.picklist(SOURCES)),
      "Preference order (30 per step). A release with no recognisable source gets no bonus but is not rejected.",
    ),
    codecs: doc(v.array(v.picklist(CODECS)), "Preference order (10 per step). Not listed = rejected."),
    audio: doc(
      v.array(v.string()),
      'Wanted audio languages as ISO 639-1 codes, e.g. ["en", "nl"]. Tagged releases with one of them (or MULTi) score +40; tagged with none -100; untagged releases are the original language and neutral.',
    ),
    reject: doc(v.array(v.string()), "Words that reject a release outright when they appear as a token in its name."),
    min_seeders: doc(v.number(), "Releases with fewer seeders are rejected."),
    bitrate: doc(v.record(v.picklist(RESOLUTIONS), window), "Per-resolution bitrate windows in Mbps."),
    mb_per_min: doc(
      v.never('mb_per_min is gone: use bitrate = { "1080p" = { min = 2, max = 25 } } in Mbps'),
      'Removed. Use bitrate = { "1080p" = { min = 2, max = 25 } } in Mbps.',
    ),
  }),
);

const client = v.strictObject({
  url: doc(v.string(), "RPC / WebUI URL, e.g. http://127.0.0.1:9091"),
  user: v.optional(v.string()),
  pass: v.optional(v.string()),
  download_dir: v.optional(doc(v.string(), "Override the client's download directory as seen from this machine.")),
});

const builtin = v.strictObject({
  download_dir: doc(v.string(), "Where the daemon's own torrent engine writes downloads."),
  listen_port: v.optional(doc(v.number(), "TCP/uTP port for incoming peers. Random when unset.")),
});

const optionalRecord = <T extends v.GenericSchema>(s: T) => v.optional(v.record(v.string(), s), {});

// One indexer's settings, as written in config.toml or saved from the web
// (db.indexers stores the same shape).
export const CustomIndexerSchema = v.strictObject({
  url: doc(v.string(), "Search URL; {query} is replaced by the search term, {cat} by the `cat` entry for the kind."),
  format: doc(v.picklist(["json", "rss"]), "Response format."),
  kinds: v.optional(doc(v.array(Kind), "What this site is searched for."), ["movie", "show"]),
  cat: v.optional(
    doc(
      v.strictObject({ movie: v.optional(v.string()), show: v.optional(v.string()) }),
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

// Referenced by the #:schema line init writes; generated by bun run schema.
export const SCHEMA_URL = "https://raw.githubusercontent.com/elsmr/skoop/main/schema/config.json";

export const ConfigSchema = v.strictObject({
  library: doc(
    v.strictObject({
      movies: doc(v.string(), "Root folder for movies; one subfolder per film."),
      shows: doc(v.string(), "Root folder for shows; one subfolder per show, seasons below."),
    }),
    "Where the organized media lives. skoop never writes outside these two roots.",
  ),
  handoff: v.optional(
    doc(
      v.strictObject({
        strategy: v.optional(
          doc(
            v.picklist(["hardlink", "copy", "move"]),
            "hardlink: library and seeding copy share one inode (same filesystem). copy: across filesystems. move: stop seeding at import.",
          ),
          "hardlink",
        ),
        seed_ratio: v.optional(
          doc(v.number(), "Per-torrent ratio limit set on add; the torrent and its data are removed once reached."),
          1,
        ),
      }),
      "How a finished download becomes a library file.",
    ),
    {},
  ),
  naming: v.optional(
    doc(
      v.strictObject({
        preset: v.optional(doc(v.picklist(["jellyfin", "plex"]), "Folder and file naming convention."), "jellyfin"),
        movie: v.optional(doc(v.string(), "Custom movie path template; overrides the preset.")),
        episode: v.optional(doc(v.string(), "Custom episode path template; overrides the preset.")),
      }),
      "Library layout.",
    ),
    {},
  ),
  quality: v.optional(
    doc(
      v.strictObject({
        profile: v.optional(
          doc(v.string(), "Default quality profile: uhd (built in, default), hd, compact, or one from [profiles]."),
        ),
        ...profile.entries,
        movie: v.optional(doc(profile, "Tweaks applied to movies only."), {}),
        episode: v.optional(doc(profile, "Tweaks applied to episodes and season packs only."), {}),
      }),
      "Which release to pick. Keys here tweak the chosen profile for everything.",
    ),
    {},
  ),
  profiles: doc(
    optionalRecord(profile),
    "Your own quality profiles, each layered on its `base`. Select with quality.profile, get --profile, or [titles].",
  ),
  titles: doc(
    optionalRecord(v.strictObject({ profile: doc(v.string(), "Profile name for this title.") })),
    "Per-title profile pins, keyed by IMDb id (tt…). `skoop profile <title> <profile>` writes these.",
  ),
  disk: v.optional(
    v.strictObject({
      min_free_gb: v.optional(
        doc(v.number(), "Free space that must remain in the download dir after a release is added."),
        20,
      ),
    }),
    {},
  ),
  metadata: v.optional(
    doc(
      v.strictObject({
        order: v.optional(
          doc(
            v.array(v.picklist(["tmdb", "omdb", "mdblist", "tvmaze", "cinemeta"])),
            "Provider precedence; keyless providers are skipped when no key is configured.",
          ),
          ["tmdb", "omdb", "mdblist", "tvmaze", "cinemeta"],
        ),
        tmdb: v.optional(v.strictObject({ api_key: v.string() })),
        omdb: v.optional(v.strictObject({ api_key: v.string() })),
        mdblist: v.optional(v.strictObject({ api_key: v.string() })),
      }),
      "Title resolution. IMDb id is the canonical key; providers fill in the rest.",
    ),
    {},
  ),
  indexers: v.optional(
    doc(
      v.strictObject({
        trackers: v.optional(
          doc(
            v.array(v.string()),
            "Announce URLs for custom indexers that set none of their own; DHT only when empty. When set, the web app's Settings › Trackers is read-only; leave it out to manage the list there.",
          ),
          [],
        ),
        custom: doc(
          optionalRecord(CustomIndexerSchema),
          "Any site with a search API that returns JSON or RSS, one table per site. Nothing is configured by default; the web app can add more.",
        ),
        torznab: doc(
          optionalRecord(TorznabIndexerSchema),
          "Torznab/Newznab endpoints (Jackett, Prowlarr), one table per indexer.",
        ),
      }),
      "Where releases are searched.",
    ),
    {},
  ),
  clients: v.optional(
    doc(
      v.strictObject({
        transmission: v.optional(client),
        qbittorrent: v.optional(client),
        builtin: v.optional(builtin),
      }),
      "Torrent clients. The first configured one is used unless --client says otherwise. `builtin` runs inside the skoop daemon; no other software needed.",
    ),
    {},
  ),
  players: v.optional(
    doc(
      v.strictObject({
        jellyfin: v.optional(v.strictObject({ url: v.string(), api_key: v.string() })),
        plex: v.optional(v.strictObject({ url: v.string(), token: v.string() })),
      }),
      "Media servers to notify when files land; only the changed folders are rescanned.",
    ),
    {},
  ),
  enrich: v.optional(
    v.strictObject({
      deadline_days: v.optional(duration("days"), 30),
      subtitles: v.optional(
        v.strictObject({
          // Fetched only once a provider key is configured; empty disables.
          languages: v.optional(v.array(v.string()), ["en"]),
          providers: v.optional(v.array(v.string()), ["subdl", "opensubtitles"]),
          sdh: v.optional(v.picklist(["never", "fallback", "prefer"]), "never"),
          opensubtitles: v.optional(v.strictObject({ api_key: v.string(), user: v.string(), pass: v.string() })),
          subdl: v.optional(v.strictObject({ api_key: v.string() })),
        }),
        {},
      ),
      trickplay: v.optional(
        doc(
          v.strictObject({
            enabled: v.optional(v.boolean(), false),
            interval: v.optional(doc(v.number(), "Seconds between thumbnails."), 15),
            width: v.optional(doc(v.number(), "Thumbnail width in pixels."), 240),
            tile: v.optional(doc(v.number(), "Thumbnails per sheet row and column."), 10),
            quality: v.optional(doc(v.number(), "ffmpeg JPEG qscale, 2 (best) to 31."), 6),
          }),
          "Seek-preview sheets for the web player, one keyframe-only ffmpeg pass per file into <title>/.skoop/. Decoded on the GPU when [hwaccel] finds one.",
        ),
        {},
      ),
      keyframes: v.optional(
        doc(
          v.strictObject({ enabled: v.optional(v.boolean(), true) }),
          "Keyframe index the web player needs to stream anything the browser cannot play as is; one ffprobe read of each file into <title>/.skoop/.",
        ),
        {},
      ),
      skips: v.optional(
        doc(
          v.strictObject({
            enabled: v.optional(v.boolean(), true),
            crowd: v.optional(
              doc(v.boolean(), "Ask skipdb.tv and theintrodb.org for times this file has no evidence of its own."),
              true,
            ),
          }),
          "Where the intro and credits are, for the web player to skip and to count an episode watched: named chapters, audio an episode shares with its neighbours (a few minutes of each decoded once), crowd-sourced times checked against the picture.",
        ),
        {},
      ),
      subtitle_timing: v.optional(
        doc(
          v.strictObject({ enabled: v.optional(v.boolean(), true) }),
          "Timing offset of each sidecar subtitle against the audio, for the web player to apply by default: the first audio track decoded once per file, then one alignment per subtitle.",
        ),
        {},
      ),
    }),
    {},
  ),
  follow: v.optional(
    doc(
      v.strictObject({
        movie_wait_days: v.optional(
          doc(
            duration("days"),
            "Days after theatrical release before a followed movie is searched, when no digital date is known.",
          ),
          60,
        ),
        check_hours: v.optional(
          doc(
            duration("hours"),
            "Hours between searches for a followed title. Hourly while something aired in the last 14 days.",
          ),
          6,
        ),
        stale_days: v.optional(
          doc(
            duration("days"),
            "A follow wanting something this long with nothing found is flagged in status and doctor.",
          ),
          60,
        ),
      }),
      "Standing wants created by `skoop follow` or `get --follow`; the daemon re-checks them.",
    ),
    {},
  ),
  daemon: v.optional(
    doc(
      v.strictObject({
        listen: v.optional(
          doc(v.string(), "host:port the daemon listens on for hook pings and /health."),
          "127.0.0.1:7788",
        ),
        // What client hook scripts curl; differs from `listen` when the client
        // runs in a container (host.docker.internal) or on another host.
        hook_url: v.optional(
          doc(
            v.string(),
            "URL the client's hook scripts call. Only needed when the client cannot reach `listen` (e.g. http://host.docker.internal:7788).",
          ),
        ),
        reconcile_min: v.optional(
          doc(
            duration("minutes"),
            "Minutes between safety-net passes over active jobs; hooks and inotify do the real-time work.",
          ),
          15,
        ),
        origins: v.optional(
          doc(
            v.array(
              v.pipe(
                v.string(),
                v.url(),
                v.transform((s) => new URL(s).origin),
              ),
            ),
            'Every address people open the web app on, e.g. ["https://skoop.example.com", "http://192.168.1.7:7788"]. Requests for any other host are refused, and a reverse proxy\'s X-Forwarded-Host/Proto are honoured. The daemon\'s own IP addresses on the listen port are always welcome (that is where Cast devices stream from). The first entry is what setup hints print. Unset: whatever host the request names, forwarded headers ignored, LAN address printed.',
          ),
        ),
      }),
      "The background process registered by `skoop service install`.",
    ),
    {},
  ),
  auth: v.optional(
    doc(
      v.strictObject({
        session_days: v.optional(
          doc(duration("days"), "How long a browser stays signed in to the login page without re-authenticating."),
          30,
        ),
        refresh_days: v.optional(
          doc(duration("days"), "Lifetime of a refresh token; each use issues a new one and retires the old."),
          30,
        ),
        access_minutes: v.optional(
          doc(duration("minutes"), "Lifetime of an access token. Role changes take effect within this window."),
          15,
        ),
        media_hours: v.optional(
          doc(
            duration("hours"),
            "Lifetime of the media-only token a player exchanges its access token for (RFC 8693); it rides in stream URLs, so it is as narrow as it is long.",
          ),
          12,
        ),
      }),
      "Who may use the web app and API. The daemon is its own OAuth 2.1 / OpenID Connect server; the first visitor claims the owner account with the setup token the daemon prints.",
    ),
    {},
  ),
  hwaccel: v.optional(
    doc(
      v.strictObject({
        mode: v.optional(
          doc(
            v.picklist(["auto", "off", ...HWACCEL_KINDS]),
            "auto tries cuda, vaapi, qsv (Linux) or videotoolbox (macOS), best first, and keeps the first that opens; off never touches the GPU; a name tries only that one.",
          ),
          "auto",
        ),
        device: v.optional(
          doc(
            v.string(),
            "With an explicit mode: the render node (vaapi, qsv: /dev/dri/renderD128) or adapter index (cuda: 0). auto tries every node it finds.",
          ),
        ),
      }),
      "GPU video decoding for everything ffmpeg does on video frames (trickplay today). Detected once per process; whatever fails falls back to software and says why in doctor and the log.",
    ),
    {},
  ),
  cast: v.optional(
    doc(
      v.strictObject({
        app_id: v.optional(
          doc(
            v.pipe(v.string(), v.regex(/^[0-9A-F]{8}$/)),
            "Cast receiver application id. The default is skoop's own receiver: subtitles drawn like the web player, original audio where the TV decodes it. CC1AD845 is Google's, for a TV that cannot launch skoop's.",
          ),
          "41EBC311",
        ),
      }),
      "Chromecast. The daemon finds devices over mDNS on its own network and is the sender, so any browser can cast.",
    ),
    {},
  ),
});

export const hookUrl = (c: Config) => c.daemon.hook_url ?? `http://${c.daemon.listen}`;

// The address of this machine a phone on the same network would use. A guess:
// virtual interfaces (docker, bridges, VPNs) are skipped by name, and the
// home ranges are preferred in the order they are usually handed out.
const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|tailscale|wg|tun|utun|zt|lo)/;
const rank = (ip: string) => (ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : 2);
const lanAddress = (): string | undefined =>
  Object.entries(networkInterfaces())
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, addrs]) => addrs ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => a.address)
    .toSorted((a, b) => rank(a) - rank(b))[0];

const listenPort = (c: Config) => c.daemon.listen.slice(c.daemon.listen.lastIndexOf(":") + 1);

// The daemon at one of its own addresses, e.g. for a TV on the interface
// that reaches it. A dual-stack socket reports IPv4 as ::ffff:a.b.c.d;
// real IPv6 needs its brackets.
export const ownOrigin = (c: Config, address: string) => {
  const ip = address.replace(/^::ffff:/i, "");
  return `http://${ip.includes(":") ? `[${ip}]` : ip}:${listenPort(c)}`;
};

// Whether `origin` is this machine's IP on the listen port. An IP literal
// cannot be a DNS-rebinding target, so these are always welcome; a dropped
// header ("") is not an origin at all.
export const isOwnOrigin = (c: Config, origin: string): boolean => {
  if (!URL.canParse(origin)) return false;
  const u = new URL(origin);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  return (
    u.protocol === "http:" &&
    (u.port || "80") === listenPort(c) &&
    Object.values(networkInterfaces()).some((addrs) => addrs?.some((a) => a.address === host))
  );
};

// Where to tell a person to open the web app: the first listed origin, else
// this machine on the listen port, by LAN address when it binds everywhere.
export const publicUrl = (c: Config) => {
  if (c.daemon.origins?.[0]) return c.daemon.origins[0];
  const i = c.daemon.listen.lastIndexOf(":");
  const host = c.daemon.listen.slice(0, i);
  const port = c.daemon.listen.slice(i + 1);
  const everywhere = host === "" || host === "0.0.0.0" || host === "[::]";
  return `http://${everywhere ? (lanAddress() ?? "localhost") : host}:${port}`;
};

export type Config = v.InferOutput<typeof ConfigSchema>;
export type ProfileLayer = v.InferOutput<typeof profile>;

const xdg = (envVar: string, fallback: string) => process.env[envVar] ?? join(homedir(), fallback);

export const paths = (() => {
  const home = process.env.SKOOP_HOME;
  const config = home ?? join(xdg("XDG_CONFIG_HOME", ".config"), "skoop");
  const data = home ?? join(xdg("XDG_DATA_HOME", ".local/share"), "skoop");
  return {
    configFile: join(config, "config.toml"),
    dataDir: data,
    db: join(data, "skoop.db"),
    // RSA key the daemon signs tokens with; created on first start.
    signingKey: join(data, "oauth.pem"),
    // client_secret of the `skoop-cli` OAuth client, shared with CLI processes on this machine.
    cliSecret: join(data, "cli.secret"),
    // The daemon's current setup code while the install has no owner; gone once claimed.
    setupCode: join(data, "setup.code"),
  };
})();

const ENV_PREFIX = "SKOOP_";

// Numbers, booleans and arrays come in as JSON; anything else is a string.
const coerce = (raw: string): unknown => attempt("env", (): unknown => JSON.parse(raw)).unwrapOr(raw);

const Table = v.record(v.string(), v.unknown());
const isTable = (x: unknown): x is Record<string, unknown> => v.is(Table, x);

const setPath = (obj: Record<string, unknown>, keys: string[], value: unknown): Record<string, unknown> => {
  const [head, ...rest] = keys;
  if (head === undefined) return obj;
  const child = obj[head];
  return {
    ...obj,
    [head]: rest.length === 0 ? value : setPath(isTable(child) ? child : {}, rest, value),
  };
};

const isSet = (e: [string, string | undefined]): e is [string, string] =>
  e[0].startsWith(ENV_PREFIX) && e[0] !== "SKOOP_HOME" && e[1] !== undefined;

// SKOOP_CLIENTS__TRANSMISSION__PASS=x → clients.transmission.pass; double
// underscore nests so keys like min_free_gb stay intact.
export const applyEnv = (raw: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env) =>
  Object.entries(env)
    .filter(isSet)
    .reduce((acc, [k, val]) => setPath(acc, k.slice(ENV_PREFIX.length).toLowerCase().split("__"), coerce(val)), raw);

export const parseConfig = (raw: unknown): R<Config> => {
  const result = v.safeParse(ConfigSchema, raw);
  if (result.success) return ok(result.output);
  const issues = result.issues.map(
    (i) => `  ${v.getDotPath(i) ?? "(root)"}: ${i.type === "strict_object" ? "unknown key" : i.message}`,
  );
  return err(fail("config", `invalid config:\n${issues.join("\n")}`));
};

export const parseToml = (text: string): R<Record<string, unknown>> =>
  attempt("config", () => Bun.TOML.parse(text)).andThen(parse("config", Table));

export const loadConfig = (file = paths.configFile): RA<Config> =>
  attemptAsync("config", Bun.file(file).exists())
    .andThen((exists) =>
      exists
        ? attemptAsync("config", Bun.file(file).text())
        : err(fail("config", `no config at ${file}; run skoop init`)),
    )
    .andThen(parseToml)
    .map((raw) => applyEnv(raw))
    .andThen(parseConfig);
