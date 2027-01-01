import { homedir, networkInterfaces } from "node:os";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, posix, resolve, win32 } from "node:path";
import * as v from "valibot";
import {
  Client,
  CustomIndexerSchema,
  DEFAULT_PROFILE,
  doc,
  parse,
  ProfileLayer,
  TorznabIndexerSchema,
} from "@skoop/contract";
import { enrichSchemas } from "./adapters/enrichers";
import { isSecureUrl } from "./adapters/http";
import { KINDS as HWACCEL_KINDS } from "./plan/hwaccel";
import { attempt, attemptAsync, err, fail, ok, type R, type RA, type Result } from "@skoop/std/result";

// Users write plain numbers in the unit the key names; code gets a Duration,
// which throws on a fraction and past what it can hold.
const duration = (unit: "minutes" | "hours" | "days") =>
  v.pipe(
    v.number(),
    v.integer("must be a whole number"),
    v.maxValue(100_000_000, "is too large"),
    v.transform((n) => Temporal.Duration.from({ [unit]: n })),
  );

const builtin = v.strictObject({
  download_dir: v.optional(
    doc(
      v.string(),
      "Where the daemon's own torrent engine writes downloads. Default: ~/Downloads ($SKOOP_HOME/downloads in Docker). Put it on the library's filesystem for hardlink handoff.",
    ),
  ),
  per_drive: v.optional(
    doc(
      v.boolean(),
      "With handoff.strategy hardlink: a title bound for a library folder on another filesystem than download_dir downloads into that folder's hidden .skoop-downloads, so the import hardlinks instead of copying and the files take their space once while seeding. On a drive without hardlinks (exFAT, FAT) the file is renamed into the library and seeded from there. Default: true.",
    ),
  ),
  listen_port: v.optional(
    doc(
      v.number(),
      "TCP/uTP port for incoming peers. Unset: picked at random once and kept in the data dir; UPnP/NAT-PMP asks the router to forward it.",
    ),
  ),
  download_kbs: v.optional(doc(v.number(), "Download cap in kB/s. Unset: unlimited.")),
  upload_kbs: v.optional(doc(v.number(), "Upload cap in kB/s. Unset: unlimited.")),
  trackers: v.optional(
    doc(
      v.array(
        v.pipe(
          v.string(),
          v.check((s) => URL.canParse(s), "not a URL"),
        ),
      ),
      "Announce URLs added to every torrent whose metadata shows it is public; a private torrent, or a magnet still fetching its metadata, never reaches them. Unset: none.",
    ),
  ),
});

// Every message is our own: the validator's would quote the value, and one of them is a secret.
const filled = v.pipe(v.string("must be text, in quotes"), v.nonEmpty("is empty"));
// Not empty: `[]` could mean nobody as well as not set.
const groups = (what: string) =>
  v.optional(
    doc(
      v.pipe(v.array(filled, 'must be a list, like ["admins"]'), v.minLength(1, "must name a group, or be left out")),
      what,
    ),
  );
const oidc = v.pipe(
  v.strictObject({
    issuer: doc(
      v.pipe(
        filled,
        v.check((s) => /^https?:\/\/[^\s?#]+$/.test(s) && URL.canParse(s), "must be an http(s) URL without ? or #"),
        v.check(
          (s) => !URL.canParse(s) || new URL(s).username + new URL(s).password === "",
          "must not hold a password",
        ),
        v.check((s) => !s.includes("/.well-known/"), "must be the issuer, without /.well-known/…"),
      ),
      "The provider's issuer URL, exactly as it calls itself, final slash included. Its discovery document is read from there at the first sign-in.",
    ),
    client_id: doc(filled, "The client id the provider gave Skoop."),
    client_secret: doc(
      filled,
      "The client secret the provider gave Skoop. As its redirect address, give the provider <Skoop's address>/oauth/oidc/callback.",
    ),
    name: v.optional(
      doc(
        v.pipe(filled, v.trim(), v.nonEmpty("is empty"), v.maxLength(40, "must be 40 characters at most")),
        "What people call the provider, for the sign-in button.",
      ),
      "OpenID Connect",
    ),
    scopes: v.optional(
      doc(
        v.array(
          v.pipe(
            v.string("must be text, in quotes"),
            v.regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/, "must be one scope per entry"),
          ),
          'must be a list, like ["openid", "groups"]',
        ),
        "Scopes to ask for; openid is always asked for, offline_access never.",
      ),
      ["openid", "profile"],
    ),
    owner_groups: groups(
      "Groups at the provider whose members are owners here, with full control. With any of the three lists set, the groups decide everyone's role, at each sign-in at the provider: the highest match counts, and someone in none of them does not get in. Compared exactly, case included.",
    ),
    manager_groups: groups("Groups whose members are managers; see owner_groups."),
    viewer_groups: groups("Groups whose members are viewers; see owner_groups."),
    groups_claim: v.optional(
      doc(filled, "The claim that lists someone's groups, in the ID token or in UserInfo."),
      "groups",
    ),
    allow_http: v.optional(
      doc(
        v.boolean("must be true or false"),
        "Allow a provider, and Skoop's own address, on plain http. Anyone on the network between can then sign in as someone else, and OAuth forbids it (RFC 9700 2.6); the daemon warns at every start.",
      ),
      false,
    ),
  }),
  v.forward(
    v.check(
      (o) => o.allow_http || !URL.canParse(o.issuer) || isSecureUrl(o.issuer),
      "must be https (or set allow_http, and read what it says)",
    ),
    ["issuer"],
  ),
);

// The last day the token works. Its end is the start of the day after, in UTC.
const lastDay = v.pipe(
  v.string("must be a date, like 2027-12-31"),
  v.check(
    (s) => /^\d{4}-\d\d-\d\d$/.test(s) && attempt("config", () => Temporal.PlainDate.from(s)).isOk(),
    "must be a date, like 2027-12-31",
  ),
  v.transform((s) => Temporal.PlainDate.from(s)),
);
export const tokenEnds = (last: Temporal.PlainDate): Temporal.Instant =>
  last.add({ days: 1 }).toZonedDateTime("UTC").toInstant();
// Whole days a token still works, 0 on its last one and below that once it is over.
export const tokenDaysLeft = (last: Temporal.PlainDate): number =>
  Math.ceil(Temporal.Now.instant().until(tokenEnds(last)).total("days")) - 1;
// From when its end is worth telling an owner about.
export const TOKEN_NOTICE_DAYS = 30;
const scim = v.strictObject({
  token: doc(
    v.pipe(
      filled,
      v.minLength(32, "must be 32 characters or more: make one with `openssl rand -hex 32`"),
      // RFC 6750 2.1: what fits in a Bearer header.
      v.regex(/^[A-Za-z0-9._~+/-]+=*$/, "may hold only letters, digits and - . _ ~ + /, with = at the end"),
    ),
    "What the provider signs in to /scim/v2 with, and good for nothing else. 32 random characters or more: `openssl rand -hex 32`. Whoever has it can turn people off and, with owner_groups set, make owners.",
  ),
  token_expires: doc(
    lastDay,
    "The last day the token works, in UTC, like 2027-12-31. After it, people removed at the provider stay in Skoop until there is a new token; owners are warned from 30 days before.",
  ),
  owner_groups: groups(
    "Groups whose members are owners, by the name the provider sends over SCIM, which may be another than in auth.oidc. With any of the three lists set, membership decides the role of everyone the provider sent, at once, and their groups at sign-in no longer count: the highest match wins, and someone in none of them is turned off. Whoever the provider has not sent gets in only by groups in auth.oidc. Compared exactly, case included.",
  ),
  manager_groups: groups("Groups whose members are managers; see owner_groups."),
  viewer_groups: groups("Groups whose members are viewers; see owner_groups."),
  allow_http: v.optional(
    doc(
      v.boolean("must be true or false"),
      "Allow the provider to call Skoop on plain http. Anyone on the network between can then read the token and use it, and SCIM forbids it (RFC 7644 7.4); the daemon warns at every start.",
    ),
    false,
  ),
});

const optionalRecord = <T extends v.GenericSchema>(s: T) => v.optional(v.record(v.string(), s), {});

// Referenced by the #:schema line init writes; generated by bun run schema.
export const SCHEMA_URL = "https://raw.githubusercontent.com/elsmr/skoop/main/schema/config.json";

// What `skoop init --yes` (and the daemon, on first start) writes when it
// finds no media folders. A [library] still at these values is treated as
// unset, so the web app may point it elsewhere (flow/library.ts).
export const LIBRARY_DEFAULTS = { movies: ["/media/Movies"], series: ["/media/Series"] };

// What `skoop init` and the first start write besides, whoever is asked. Still
// at these values, nobody chose them, so they do not lock the setting in the app.
const INIT_DEFAULTS: Record<string, unknown> = {
  "handoff.strategy": "hardlink",
  "handoff.seed_ratio": 1,
  "naming.preset": "jellyfin",
  "quality.profile": DEFAULT_PROFILE,
  "disk.min_free_gb": 20,
  "metadata.order": ["tmdb", "omdb", "mdblist", "tvmaze", "cinemeta"],
  "enrich.subtitles.languages": ["en"],
  "daemon.listen": "127.0.0.1:5700",
  "daemon.reconcile_min": 15,
};

// One folder, or a list of them (one per drive); read as a list.
const roots = (text: string) =>
  doc(
    v.union([
      v.pipe(
        v.string(),
        v.transform((s) => [s]),
      ),
      v.pipe(v.array(v.string()), v.minLength(1, "at least one folder")),
    ]),
    text,
  );

const Raw = v.strictObject({
  // Absent reads as the defaults, which leaves the roots to the web app (the
  // desktop app writes no [library]).
  library: v.optional(
    doc(
      v.strictObject({
        movies: roots(
          "Root folder for movies, or a list of them; one subfolder per movie. One ending in /* is every folder right inside it, looked up when Skoop starts; one that is gone by then counts as taken out of the library.",
        ),
        series: roots(
          "Root folder for series, or a list of them; one subfolder per series, seasons below. /* as for movies.",
        ),
      }),
      "Where the organized media lives. Skoop never writes outside these roots. With several roots for a kind, a title is read from all of them and an import goes where it has room, preferring the drive that already holds the title, then disk.save_movies_to or disk.save_series_to, then one it can hardlink to. Absent: the folders set in the web app.",
    ),
    LIBRARY_DEFAULTS,
  ),
  handoff: v.optional(
    doc(
      v.strictObject({
        strategy: v.optional(
          doc(
            v.picklist(["hardlink", "copy", "move"]),
            "hardlink: library and seeding copy share one inode; where that cannot be (another drive, FAT or exFAT), see clients.builtin.per_drive, else a copy. copy: always. move: stop seeding at import.",
          ),
          "hardlink",
        ),
        seed_ratio: v.optional(
          doc(v.number(), "Per-torrent ratio limit set on add; the torrent and its data are removed once reached."),
          1,
        ),
        stuck_after_min: v.optional(
          doc(
            duration("minutes"),
            "Minutes without a new byte (fetching metadata included, paused excluded) before a download is swapped for another release, or failed when there is none. 0: never.",
          ),
          30,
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
          doc(
            v.string(),
            `Default quality profile; ${DEFAULT_PROFILE} when left out. Built in: compact, uhd, uhd-sdr, uhd-compact, hd and 720p; or one from [quality.profiles].`,
          ),
        ),
        profiles: doc(
          optionalRecord(ProfileLayer),
          "Your own quality profiles, each layered on its `base`; one named like a built-in profile takes its place. Select with quality.profile, --quality, or [titles].",
        ),
        ...ProfileLayer.entries,
        movie: v.optional(doc(ProfileLayer, "Tweaks applied to movies only."), {}),
        episode: v.optional(doc(ProfileLayer, "Tweaks applied to episodes and season packs only."), {}),
      }),
      "Which release to pick. Keys here tweak the chosen profile for everything.",
    ),
    {},
  ),
  titles: doc(
    optionalRecord(v.strictObject({ quality: doc(v.string(), "Quality profile for this title.") })),
    "Per-title profile pins, keyed by IMDb id (tt…). `skoop quality pin <title> <profile>` writes these.",
  ),
  disk: v.optional(
    v.strictObject({
      min_free_gb: v.optional(
        doc(
          v.number(),
          "Free space that must remain in the download dir after a release is added, and on a library root after an import copies into it.",
        ),
        20,
      ),
      save_movies_to: v.optional(
        doc(
          v.string(),
          "One of library.movies: where new movies go, downloaded straight to that drive where per_drive can. A movie already on another drive stays there, and a full or missing drive is passed over. Default: where there is room, preferring a folder download_dir can hardlink to.",
        ),
      ),
      save_series_to: v.optional(doc(v.string(), "One of library.series: as save_movies_to, for new series.")),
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
            "Announce URLs for custom indexers that set none of their own. Empty: the web app's list, which starts with a few public ones. When set, the web app's Settings › Trackers is read-only; leave it out to manage the list there.",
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
        transmission: v.optional(Client),
        qbittorrent: v.optional(Client),
        builtin: v.optional(builtin),
      }),
      "Torrent clients. `builtin` (an engine inside the Skoop daemon) is always available and is the default; an external client listed here is preferred over it. --client picks one explicitly.",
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
      ...enrichSchemas,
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
      "Standing wants created by `skoop follow`, or by `download` when asked; the daemon re-checks them.",
    ),
    {},
  ),
  images: v.optional(
    doc(
      v.strictObject({
        cache_mb: v.optional(
          doc(
            v.pipe(v.number(), v.minValue(1)),
            "Disk allowed for search thumbnails and episode stills; the oldest go when it is full. Library posters are kept regardless.",
          ),
          64,
        ),
      }),
      "Posters and stills fetched from the metadata providers, served to the web app from disk.",
    ),
    {},
  ),
  daemon: v.optional(
    doc(
      v.strictObject({
        listen: v.optional(
          doc(v.string(), "host:port the daemon listens on for hook pings and /health."),
          "127.0.0.1:5700",
        ),
        // What client hook scripts curl; differs from `listen` when the client
        // runs in a container (host.docker.internal) or on another host.
        hook_url: v.optional(
          doc(
            v.string(),
            "URL the client's hook scripts call. Only needed when the client cannot reach `listen` (e.g. http://host.docker.internal:5700).",
          ),
        ),
        reconcile_min: v.optional(
          doc(
            duration("minutes"),
            "Minutes between safety-net passes over active downloads; hooks and inotify do the real-time work.",
          ),
          15,
        ),
        log_level: v.optional(
          doc(
            v.picklist(["debug", "info", "warn", "error"]),
            "Least severe log line the daemon writes. debug adds every provider call, search decision, spawned ffmpeg and HTTP request; --verbose is the same for one run.",
          ),
          "info",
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
            'Every address people open the web app on, e.g. ["https://skoop.example.com", "http://192.168.1.7:5700"]. Requests for any other host are refused, and a reverse proxy\'s X-Forwarded-Host/Proto are honoured. The daemon\'s own IP addresses on the listen port are always welcome (that is where Cast devices stream from). The first entry is what setup hints print. Unset: whatever host the request names, forwarded headers ignored, LAN address printed.',
          ),
        ),
      }),
      "The background process registered by `skoop daemon install`.",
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
          doc(
            duration("minutes"),
            "Lifetime of an access token. Signing out, removing someone or lowering their role ends it at once; a higher role takes effect within this window.",
          ),
          15,
        ),
        media_hours: v.optional(
          doc(
            duration("hours"),
            "Lifetime of the media-only token a player exchanges its access token for (RFC 8693); it rides in stream URLs, so it is as narrow as it is long. It survives signing out of the browser it came from, not a new password or removing the person.",
          ),
          12,
        ),
        oidc: v.optional(
          doc(
            oidc,
            "Sign in at an OpenID Connect provider as well as with a password. Someone new becomes a viewer, unless groups are set: then those decide. Set daemon.origins to the https address people use. ID tokens must be signed with the provider's key pair, not HS256.",
          ),
        ),
        scim: v.optional(
          doc(
            scim,
            "Let the provider in auth.oidc make, turn off and remove people here by itself, with SCIM 2.0 at <Skoop's address>/scim/v2. Needs auth.oidc: who the provider sends is who signs in there.",
          ),
        ),
      }),
      "Who may use the web app and API. The daemon is its own OAuth 2.1 / OpenID Connect server; the first visitor claims the owner account with the setup token the daemon prints, or someone in auth.oidc.owner_groups signs in.",
    ),
    {},
  ),
  playback: v.optional(
    doc(
      v.strictObject({
        stream_while_downloading: v.optional(
          doc(
            v.boolean(),
            "Offer Play on a title still downloading, in a client that can read a file before it completes (builtin): it plays from the start once its index and first seconds are on disk, and the timeline grows with the download. Play now always downloads through Skoop's own engine, even when an external client is set. Unset: on with no external client, off with one; the owner can switch it in the web app.",
          ),
        ),
      }),
      "The web player and what the daemon serves it.",
    ),
    {},
  ),
  hwaccel: v.optional(
    doc(
      v.strictObject({
        mode: v.optional(
          doc(
            v.picklist(["auto", "off", ...HWACCEL_KINDS]),
            "auto tries cuda, vaapi, qsv (Linux), videotoolbox (macOS) or d3d11va, qsv, cuda (Windows), best first, and keeps the first that opens; off never touches the GPU; a name tries only that one.",
          ),
          "auto",
        ),
        device: v.optional(
          doc(
            v.string(),
            "With an explicit mode: the render node (vaapi, qsv on Linux: /dev/dri/renderD128) or adapter index (cuda, d3d11va, qsv on Windows: 0). auto tries every node it finds.",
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
            "Cast receiver application id. The default is Skoop's own receiver: subtitles drawn like the web player, original audio where the TV decodes it. CC1AD845 is Google's, for a TV that cannot launch Skoop's.",
          ),
          "41EBC311",
        ),
      }),
      "Chromecast. The daemon finds devices over mDNS on its own network and is the sender, so any browser can cast.",
    ),
    {},
  ),
});

export const ConfigSchema = v.pipe(
  Raw,
  v.forward(
    v.check((c) => !c.auth.scim || c.auth.oidc !== undefined, "needs auth.oidc, the provider these people sign in at"),
    ["auth", "scim"],
  ),
  v.transform((c) => ({
    ...c,
    clients: {
      ...c.clients,
      builtin: {
        ...c.clients.builtin,
        download_dir: c.clients.builtin?.download_dir ?? paths.downloads,
        per_drive: c.clients.builtin?.per_drive ?? true,
      },
    },
  })),
);

// http://user:password@host, which no response may repeat.
const LOGIN = /^(https?:\/\/)[^/?#]*@/i;
export const holdsLogin = (url: string) => LOGIN.test(url);
export const withoutLogin = (url: string) => url.replace(LOGIN, "$1");

export const hookUrl = (c: Config) => c.daemon.hook_url ?? `http://${c.daemon.listen}`;

// The address of this machine a phone on the same network would use. A guess:
// virtual interfaces (docker, bridges, VPNs) are skipped by name, and the
// home ranges are preferred in the order they are usually handed out.
const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|tailscale|wg|tun|utun|zt|lo)/;
const rank = (ip: string) => (ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : 2);
export const lanAddresses = (): string[] =>
  Object.entries(networkInterfaces())
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, addrs]) => addrs ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => a.address)
    .toSorted((a, b) => rank(a) - rank(b));
const lanAddress = (): string | undefined => lanAddresses()[0];
export const listenPort = (c: Config) => Number(c.daemon.listen.slice(c.daemon.listen.lastIndexOf(":") + 1));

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
    Number(u.port || "80") === listenPort(c) &&
    Object.values(networkInterfaces()).some((addrs) => addrs?.some((a) => a.address === host))
  );
};

const splitListen = (listen: string) => {
  const i = listen.lastIndexOf(":");
  const host = listen.slice(0, i);
  return { host, port: listen.slice(i + 1), everywhere: host === "" || host === "0.0.0.0" || host === "[::]" };
};

// Where to tell a person to open the web app: the first listed origin, else
// this machine on the listen port, by LAN address when it binds everywhere.
export const publicUrl = (c: Config) => {
  if (c.daemon.origins?.[0]) return c.daemon.origins[0];
  const { host, port, everywhere } = splitListen(c.daemon.listen);
  return `http://${everywhere ? (lanAddress() ?? "localhost") : host}:${port}`;
};

// Where a process on this machine reaches the daemon. A wildcard bind is
// dialled at loopback: 0.0.0.0 is no interface's address, so as an origin
// it fails the own-origin check that guards against DNS rebinding.
export const localUrl = (listen: string) => {
  const { host, port, everywhere } = splitListen(listen);
  return `http://${everywhere ? "127.0.0.1" : host}:${port}`;
};

export type Config = v.InferOutput<typeof ConfigSchema>;

// Linux keeps XDG. macOS and Windows use their native dirs, except where an
// install from before that already has a dir at the XDG spot: files are never
// moved, so each of config and data stays wherever it already is.
export const resolvePaths = (
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
  home: string,
  exists: (dir: string) => boolean,
) => {
  const { join } = platform === "win32" ? win32 : posix;
  const xdg = {
    config: join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "skoop"),
    data: join(env.XDG_DATA_HOME ?? join(home, ".local", "share"), "skoop"),
  };
  const appSupport = join(home, "Library", "Application Support", "skoop");
  const native =
    platform === "darwin"
      ? { config: appSupport, data: appSupport }
      : platform === "win32"
        ? {
            config: join(env.APPDATA ?? join(home, "AppData", "Roaming"), "skoop"),
            data: join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "skoop"),
          }
        : xdg;
  const standard = (kind: "config" | "data") => (exists(xdg[kind]) ? xdg[kind] : native[kind]);
  const config = env.SKOOP_CONFIG_DIR ?? env.SKOOP_HOME ?? standard("config");
  const data = env.SKOOP_DATA_DIR ?? env.SKOOP_HOME ?? standard("data");
  return {
    configFile: join(config, "config.toml"),
    dataDir: data,
    db: join(data, "skoop.db"),
    // RSA key the daemon signs tokens with; created on first start.
    signingKey: join(data, "oauth.pem"),
    // This server's id on the network, kept across restarts and address changes.
    serverId: join(data, "server.id"),
    // client_secret of the `skoop-cli` OAuth client, shared with CLI processes on this machine.
    cliSecret: join(data, "cli.secret"),
    // The daemon's current setup code while the install has no owner; gone once claimed.
    setupCode: join(data, "setup.code"),
    // Subtitles fetched for files still downloading, until their import.
    staging: join(data, "staging"),
    // Same convention as Transmission/qBittorrent; under SKOOP_HOME (Docker) ~ is not persisted.
    downloads: env.SKOOP_HOME ? join(env.SKOOP_HOME, "downloads") : join(home, "Downloads"),
  };
};

export const paths = resolvePaths(process.platform, process.env, homedir(), existsSync);

const ENV_PREFIX = "SKOOP_";

// Numbers, booleans and arrays come in as JSON; anything else is a string.
const coerce = (raw: string): unknown => attempt("env", (): unknown => JSON.parse(raw)).unwrapOr(raw);

const Table = v.record(v.string(), v.unknown());
export type Table = v.InferOutput<typeof Table>;
export const isTable = (x: unknown): x is Table => typeof x === "object" && !Array.isArray(x) && v.is(Table, x);

export const getPath = (x: unknown, [head, ...rest]: string[]): unknown =>
  head === undefined ? x : isTable(x) && Object.hasOwn(x, head) ? getPath(x[head], rest) : undefined;

export const setPath = (obj: Table, keys: string[], value: unknown): Table => {
  const [head, ...rest] = keys;
  if (head === undefined) return obj;
  const child = obj[head];
  return {
    ...obj,
    [head]: rest.length === 0 ? value : setPath(isTable(child) ? child : {}, rest, value),
  };
};

const dropPath = (obj: Table, [head, ...rest]: string[]): Table => {
  if (head === undefined) return obj;
  const child = obj[head];
  return Object.fromEntries(
    Object.entries(obj).flatMap(([k, x]) =>
      k !== head ? [[k, x]] : rest.length && isTable(child) ? [[k, dropPath(child, rest)]] : [],
    ),
  );
};

// Process-level knobs that share the prefix but are not config.
const NOT_CONFIG = new Set([
  "SKOOP_HOME",
  "SKOOP_CONFIG_DIR",
  "SKOOP_DATA_DIR",
  "SKOOP_E2E_UPSTREAM",
  "SKOOP_E2E_FREE_GB",
]);
const isSet = (e: [string, string | undefined]): e is [string, string] =>
  e[0].startsWith(ENV_PREFIX) && !NOT_CONFIG.has(e[0]) && e[1] !== undefined;

// auth.oidc and auth.scim by environment: their text is never read as JSON, or an id,
// secret or token of digits only would come out as a number; and an empty variable,
// which is what compose makes of one that is not set, counts as unset.
const PROVIDER_ENV = /^SKOOP_AUTH__(?:OIDC|SCIM)__(.+)$/;
const PROVIDER_JSON = new Set(["SCOPES", "ALLOW_HTTP", "OWNER_GROUPS", "MANAGER_GROUPS", "VIEWER_GROUPS"]);
const envValue = (key: string, raw: string) => {
  const name = PROVIDER_ENV.exec(key)?.[1];
  return name !== undefined && !PROVIDER_JSON.has(name) ? raw : coerce(raw);
};
const isBlank = (x: unknown) => isTable(x) && Object.values(x).every((value) => value === "");
const withoutBlankProvider = (raw: Table): Table => {
  const { auth } = raw;
  if (!isTable(auth)) return raw;
  const kept = Object.entries(auth).filter(([k, x]) => !((k === "oidc" || k === "scim") && isBlank(x)));
  return { ...raw, auth: Object.fromEntries(kept) };
};

// SKOOP_CLIENTS__TRANSMISSION__PASS=x → clients.transmission.pass; double
// underscore nests so keys like min_free_gb stay intact.
export const applyEnv = (raw: Table, env: NodeJS.ProcessEnv = process.env) =>
  withoutBlankProvider(
    Object.entries(env)
      .filter(isSet)
      .filter(([k, val]) => !(PROVIDER_ENV.test(k) && val === ""))
      .reduce(
        (acc, [k, val]) => setPath(acc, k.slice(ENV_PREFIX.length).toLowerCase().split("__"), envValue(k, val)),
        raw,
      ),
  );

// What a drive has of its own beside the folders people make.
const NOT_FOLDERS = /^(\.|lost\+found$|\$RECYCLE\.BIN$|System Volume Information$)/i;
// One that is there and cannot be read counts: it is a drive in trouble, not one that is gone.
const folders = (parent: string): string[] =>
  attempt("config", () => readdirSync(parent, { withFileTypes: true }))
    .unwrapOr([])
    .filter((e) => !NOT_FOLDERS.test(e.name))
    .filter((e) => {
      if (!e.isSymbolicLink()) return e.isDirectory();
      return attempt("config", () => statSync(resolve(parent, e.name)).isDirectory()).unwrapOr(false);
    })
    .map((e) => resolve(parent, e.name))
    .toSorted();

// A library folder "/more/movies/*" is every folder right inside /more/movies,
// for a host that mounts a drive on each. Looked up once, at the start: a drive
// that goes while Skoop runs has to be missed, or its titles are fetched again.
// A kind left with no folder at all keeps the pattern, which doctor then reports.
export const withRootPatterns = (raw: Table): Table =>
  ["movies", "series"].reduce((acc, kind) => {
    const value = getPath(acc, ["library", kind]);
    const given: unknown[] = Array.isArray(value) ? value : [value];
    const isPattern = (x: unknown): x is string => typeof x === "string" && /[\\/]\*$/.test(x);
    if (!given.some(isPattern)) return acc;
    const found = given.flatMap((x) => (isPattern(x) ? folders(dirname(x)) : [x]));
    return found.length ? setPath(acc, ["library", kind], [...new Set(found)]) : acc;
  }, raw);

export type ConfigIssue = { key: string; why: string };

export const checkConfig = (raw: unknown): Result<Config, ConfigIssue[]> => {
  const result = v.safeParse(ConfigSchema, raw);
  if (result.success) return ok(result.output);
  const complaint = (i: (typeof result.issues)[number]) =>
    i.type !== "strict_object"
      ? i.message
      : i.expected === "never"
        ? "unknown key"
        : i.received === "undefined"
          ? "missing"
          : "must be a section";
  return err(result.issues.map((i) => ({ key: v.getDotPath(i) ?? "(root)", why: complaint(i) })));
};

export const parseConfig = (raw: unknown): R<Config> =>
  checkConfig(raw).mapErr((issues) =>
    fail("config", `invalid config:\n${issues.map((i) => `  ${i.key}: ${i.why}`).join("\n")}`),
  );

export const parseToml = (text: string): R<Table> =>
  attempt("config", () => Bun.TOML.parse(text))
    // `Strings must be quoted: "…"` quotes the value, which may be a secret.
    .mapErr((f) => fail("config", f.message.replace(/: ".*$/s, "")))
    .andThen(parse("config", Table));

// `skoop init` up to 0.6.0 wrote this line. Its comment tells it from a "uhd" someone typed, which counts.
const OLD_INIT_PROFILE = /^profile = "uhd" +# builtin: /m;

const withoutInitDefaults = (file: Table, text: string): Table =>
  Object.entries({
    ...INIT_DEFAULTS,
    ...(OLD_INIT_PROFILE.test(text) && { "quality.profile": "uhd" }),
  }).reduce((acc, [key, value]) => {
    const path = key.split(".");
    return Bun.deepEquals(getPath(acc, path), value) ? dropPath(acc, path) : acc;
  }, file);

// What the operator set, before defaults: the file's tables and the environment.
// flow/settings.ts puts what was saved in the app underneath.
export type Sources = { path: string; file: Table; env: NodeJS.ProcessEnv };

export const loadSources = (path = paths.configFile): RA<Sources> =>
  attemptAsync("config", Bun.file(path).exists())
    .andThen((exists) =>
      exists
        ? attemptAsync("config", Bun.file(path).text())
        : err(
            fail(
              "config",
              `no config at ${path}\n  skoop init        set up interactively\n  skoop init --yes  write defaults (Docker, scripts); override with SKOOP_<SECTION>__<KEY> env`,
            ),
          ),
    )
    .andThen((text) =>
      parseToml(text).map((file) => ({ path, file: withoutInitDefaults(file, text), env: process.env })),
    );
