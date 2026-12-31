import { chmod, mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as p from "@clack/prompts";
import { type Check, IndexerSpec, parse } from "@skoop/contract";
import {
  buildAdapters,
  type Config,
  hookUrl,
  indexerFrom,
  LIBRARY_DEFAULTS,
  parseConfig,
  parseToml,
  paths,
  publicUrl,
  SCHEMA_URL,
} from "@skoop/core";
import { askOwner } from "./claim";
import { blockers, collectChecks, reportChecks } from "./doctor";
import { type Command, type Ctx, EXIT } from "./main";
import { confirm, dir, isTty, password, pick, pickMany, text } from "./prompt";
import { health, installService } from "./service";
import { c } from "./style";
import { attemptAsync, err, errAsync, fail, fromSafe, okAsync, type RA, traverse } from "@skoop/std/result";

type Table = Record<string, string>;

// Values as typed; the TOML they render into is validated before it is written.
type Draft = {
  library: { movies: string[]; series: string[] };
  indexers: { custom: Record<string, Table>; torznab: Record<string, Table> };
  clients: Record<string, Record<string, string>>;
  players: Record<string, Record<string, string>>;
  metadata: { tmdb?: { api_key: string }; omdb?: { api_key: string } };
  hooks: boolean;
  daemon: boolean;
  claim: boolean;
};

const DEFAULTS: Draft = {
  library: LIBRARY_DEFAULTS,
  indexers: { custom: {}, torznab: {} },
  clients: {},
  players: {},
  metadata: {},
  hooks: false,
  daemon: false,
  claim: false,
};

type Guess = { movies?: string; series?: string };

const ROOTS = [
  "/srv/media",
  "/mnt/media",
  "/srv/media",
  "/data/media",
  "/media",
  join(process.env.HOME ?? "", "Videos"),
];

const guessIn = (root: string): RA<Guess | undefined> =>
  attemptAsync("init", readdir(root))
    .orElse(() => okAsync<string[]>([]))
    .map((names) => {
      const find = (re: RegExp) => names.find((n) => re.test(n));
      const movies = find(/^movies?$/i);
      const shows = find(/^(tv|tvshows?|shows?|series)$/i);
      return movies || shows ? { movies: movies && join(root, movies), series: shows && join(root, shows) } : undefined;
    });

// First root with a recognisable layout wins.
const guessLibrary = (): RA<Guess> =>
  fromSafe(Promise.all(ROOTS.map((root) => guessIn(root).unwrapOr(undefined)))).map(
    (found) => found.find((g) => g !== undefined) ?? {},
  );

const probe = (url: string) =>
  attemptAsync("init", fetch(url, { signal: AbortSignal.timeout(1500) })).match(
    () => true,
    () => false,
  );

const step = (title: string, why: string) => p.log.step(`${c.bold(title)}  ${c.dim(why)}`);

// A failure's detail already leads with the adapter's name (its failure scope).
const report = (check: Check) =>
  p.log[check.ok ? "success" : "error"](
    check.detail?.startsWith(`${check.name}: `) ? check.detail : `${check.name}: ${check.detail}`,
  );

// The adapter's own test() decides; on failure the person chooses. `T`
// is whatever the caller keeps when the answer is "keep" or ok.
const tested = <T>(check: Check, keep: T, retry: () => RA<T>, skip: T): RA<T> => {
  report(check);
  if (check.ok) return okAsync(keep);
  return pick<"retry" | "keep" | "skip">("Connection failed", [
    { value: "retry", label: "retry" },
    { value: "keep", label: "keep these settings anyway" },
    { value: "skip", label: "skip it" },
  ]).andThen((what) => (what === "retry" ? retry() : okAsync(what === "keep" ? keep : skip)));
};

// ---- required --------------------------------------------------------------

const askLibrary = (guess: Guess) =>
  dir("Movies directory", guess.movies).andThen((movies) =>
    dir("Series directory", guess.series).map((series) => ({ movies: [movies], series: [series] })),
  );

const validName = (v: string) => (/^[a-z0-9][a-z0-9_-]*$/i.test(v) ? undefined : "letters, digits, - and _ only");

const testIndexer = (name: string, spec: unknown): RA<Check> =>
  parse("init", IndexerSpec)(spec).asyncAndThen((s) => fromSafe(indexerFrom(name, s).test()));

const askTorznab = (): RA<Record<string, Table>> =>
  text("Name", { initialValue: "jackett", validate: validName }).andThen((name) => {
    const attempt = (): RA<Record<string, Table>> =>
      text("Torznab URL", {
        placeholder: "http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab",
        validate: (v) => (/^https?:\/\//.test(v) ? undefined : "http:// or https:// URL"),
      })
        .andThen((url) => password("API key").map((api_key) => ({ url, api_key })))
        .andThen((cfg) =>
          testIndexer(name, { kind: "torznab", ...cfg }).andThen((check) =>
            tested(check, { [name]: cfg }, attempt, {}),
          ),
        );
    return attempt();
  });

// Only what the adapter cannot default: the URL, the format and, for JSON,
// where the list and the torrent identity live. Everything else is in the
// commented config the file ends up with.
const askCustom = (): RA<Record<string, Table>> =>
  text("Name", { placeholder: "mysite", validate: validName }).andThen((name) => {
    const attempt = (): RA<Record<string, Table>> =>
      text("Search URL ({query} is replaced by the search term)", {
        placeholder: "https://indexer.example/api/search?q={query}",
        validate: (v) => (/^https?:\/\/.*\{query\}/.test(v) ? undefined : "an http(s) URL containing {query}"),
      })
        .andThen((url) =>
          pick<"json" | "rss">("Response format", [
            { value: "json", label: "JSON" },
            {
              value: "rss",
              label: "RSS / Torznab-like XML",
              hint: "title, link, enclosure and size are read as usual",
            },
          ]).map((format) => ({ url, format })),
        )
        .andThen((base) =>
          base.format === "rss"
            ? okAsync<Table>(base)
            : text("JSON path to the result array (empty when the body is the array)", { placeholder: "torrents" })
                .andThen((items) =>
                  text("Field with the title", { initialValue: "title" }).map((title) => ({ items, title })),
                )
                .andThen((j) =>
                  pick<"hash" | "magnet" | "link">("How is the torrent identified?", [
                    { value: "hash", label: "info hash field", hint: "a magnet is built from it" },
                    { value: "magnet", label: "magnet URI field" },
                    { value: "link", label: ".torrent URL field" },
                  ]).andThen((idKind) =>
                    text(`Field with the ${idKind}`, { initialValue: idKind === "hash" ? "infohash" : idKind }).map(
                      (idField) => ({ ...j, [idKind]: idField }),
                    ),
                  ),
                )
                .andThen((j) =>
                  text("Field with the size (empty if none)", { initialValue: "size" }).andThen((size) =>
                    text("Field with the seeders (empty if none)", { initialValue: "seeders" }).map((seeders) => ({
                      ...base,
                      ...j,
                      ...(size ? { size } : {}),
                      ...(seeders ? { seeders } : {}),
                    })),
                  ),
                )
                .map((cfg): Table => Object.fromEntries(Object.entries(cfg).filter(([, v]) => v !== ""))),
        )
        .andThen((cfg) =>
          testIndexer(name, { kind: "custom", ...cfg }).andThen((check) => tested(check, { [name]: cfg }, attempt, {})),
        );
    return attempt();
  });

const askIndexers = (acc: Draft["indexers"] = DEFAULTS.indexers): RA<Draft["indexers"]> => {
  const have = Object.keys(acc.custom).length + Object.keys(acc.torznab).length;
  return pick<"torznab" | "custom" | "done">(have ? "Add another indexer?" : "Where should releases be searched?", [
    { value: "torznab", label: "Torznab endpoint", hint: "Jackett, Prowlarr, most private trackers" },
    { value: "custom", label: "A site with a JSON or RSS search API", hint: "public indexers; fields mapped by name" },
    {
      value: "done",
      label: have ? "That's all" : "Later, in the web app",
      hint: have ? undefined : "Settings › Indexers; skoop download finds nothing until one exists",
    },
  ]).andThen((what) => {
    if (what === "done") return okAsync(acc);
    const next =
      what === "torznab"
        ? askTorznab().map((t) => ({ ...acc, torznab: { ...acc.torznab, ...t } }))
        : askCustom().map((cu) => ({ ...acc, custom: { ...acc.custom, ...cu } }));
    return next.andThen(askIndexers);
  });
};

// ---- optional --------------------------------------------------------------

const testClient = (name: string, cfg: { url: string; user?: string; pass?: string }): RA<Check> =>
  parseConfig({ library: { movies: "/", series: "/" }, clients: { [name]: cfg } }).asyncAndThen((config) => {
    const [client] = buildAdapters(config).downloaders;
    return client ? fromSafe(client.test()) : errAsync(fail("init", `unknown client ${name}`));
  });

const askClient = (): RA<Draft["clients"]> =>
  fromSafe(Promise.all([probe("http://127.0.0.1:9091"), probe("http://127.0.0.1:8080/api/v2/app/version")])).andThen(
    ([tr, qb]) =>
      pick<string | undefined>("Torrent client", [
        { value: "transmission", label: "Transmission", hint: tr ? "found on :9091" : undefined },
        { value: "qbittorrent", label: "qBittorrent", hint: qb ? "found on :8080" : undefined },
        { value: undefined, label: "Keep the builtin engine" },
      ]).andThen((name): RA<Draft["clients"]> => {
        if (!name) return okAsync({});
        const defaults = name === "transmission" ? "http://127.0.0.1:9091" : "http://127.0.0.1:8080";
        const attempt = (): RA<Draft["clients"]> =>
          text("URL", { initialValue: defaults })
            .andThen((url) =>
              text("Username (empty if none)").andThen((user) =>
                user ? password("Password").map((pass) => ({ url, user, pass })) : okAsync({ url }),
              ),
            )
            .andThen((cfg) => testClient(name, cfg).andThen((check) => tested(check, { [name]: cfg }, attempt, {})));
        return attempt();
      }),
  );

const askPlayer = (): RA<Draft["players"]> =>
  fromSafe(
    Promise.all([probe("http://127.0.0.1:8096/System/Info/Public"), probe("http://127.0.0.1:32400/identity")]),
  ).andThen(([jf, plex]) =>
    pick<string | undefined>("Media server to notify", [
      { value: "jellyfin", label: "Jellyfin", hint: jf ? "found on :8096" : undefined },
      { value: "plex", label: "Plex", hint: plex ? "found on :32400" : undefined },
      { value: undefined, label: "None", hint: "it will notice new files on its own schedule" },
    ]).andThen((name): RA<Draft["players"]> => {
      if (!name) return okAsync({});
      const keyName = name === "plex" ? "token" : "api_key";
      return text("URL", {
        initialValue: name === "jellyfin" ? "http://127.0.0.1:8096" : "http://127.0.0.1:32400",
      }).andThen((url) =>
        password(name === "plex" ? "X-Plex-Token" : "API key (Dashboard → API Keys)").map((key) => ({
          [name]: { url, [keyName]: key },
        })),
      );
    }),
  );

const askKeys = (): RA<Draft["metadata"]> =>
  text("TMDB API key or v4 read token (empty to skip)").andThen((tmdb) =>
    text("OMDB API key (empty to skip)").map((omdb) => ({
      ...(tmdb ? { tmdb: { api_key: tmdb } } : {}),
      ...(omdb ? { omdb: { api_key: omdb } } : {}),
    })),
  );

type Extra = "client" | "player" | "keys";

const askExtras = (d: Draft): RA<Draft> =>
  pickMany<Extra | "none">("Anything else to set up now? (all optional; config.toml explains each later)", [
    {
      value: "client",
      label: "An existing torrent client",
      hint: "Transmission or qBittorrent instead of the builtin engine",
    },
    { value: "player", label: "Jellyfin or Plex", hint: "told to rescan the moment a file lands" },
    { value: "keys", label: "TMDB / OMDB keys", hint: "release dates for followed movies, Rotten Tomatoes scores" },
    { value: "none", label: "Nothing, defaults are fine" },
  ]).andThen((picked) => {
    const want = (x: Extra) => picked.includes(x);
    return (want("client") ? askClient() : okAsync<Draft["clients"]>({}))
      .andThen((clients) =>
        (want("player") ? askPlayer() : okAsync<Draft["players"]>({})).map((players) => ({ clients, players })),
      )
      .andThen((x) =>
        (want("keys") ? askKeys() : okAsync<Draft["metadata"]>({})).map((metadata) => ({ ...x, metadata })),
      )
      .andThen((x) =>
        (Object.keys(x.clients).length
          ? confirm("Install client hooks for instant imports? (a one-line curl to the daemon)", true)
          : okAsync(false)
        ).map((hooks) => ({ ...d, ...x, hooks })),
      );
  });

// ---- the file --------------------------------------------------------------

const table = (name: string, rows: Record<string, unknown>) => [
  "",
  `[${name}]`,
  ...Object.entries(rows).map(([k, v]) => `${k} = ${JSON.stringify(v)}`),
];

const folders = (xs: string[]) => JSON.stringify(xs.length === 1 ? xs[0] : xs);

const render = (d: Draft): string =>
  [
    `#:schema ${SCHEMA_URL}`,
    "# Skoop configuration — https://github.com/elsmr/skoop  (the line above gives editors completion via Taplo)",
    "# Any key can be overridden with SKOOP_<SECTION>__<KEY>, e.g. SKOOP_CLIENTS__TRANSMISSION__PASS",
    "",
    "# ═══ Required ═════════════════════════════════════════════════════════════",
    "",
    "[library]                         # writable folders, or a list per kind (one per drive); Skoop never writes outside them",
    `movies = ${folders(d.library.movies)}`,
    `series = ${folders(d.library.series)}`,
    "",
    "[indexers]                        # where releases are searched; `skoop download` finds nothing without one.",
    "                                  # The web app (Settings › Indexers) can add more without editing this file.",
    '# trackers = ["udp://tracker.example:6969/announce"]   # added to magnets built from a bare hash; the web app\'s list when empty',
    ...Object.entries(d.indexers.torznab).flatMap(([n, v]) => table(`indexers.torznab.${n}`, v)),
    ...Object.entries(d.indexers.custom).flatMap(([n, v]) => table(`indexers.custom.${n}`, v)),
    "",
    "# A Torznab endpoint (Jackett, Prowlarr, private trackers):",
    "# [indexers.torznab.jackett]",
    '# url = "http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab"',
    '# api_key = "..."',
    "# Any site with a JSON or RSS search API, one table per site:",
    "# [indexers.custom.example]",
    '# url = "https://indexer.example/search?q={query}&cat={cat}"   # {query} is the term; {cat} comes from `cat`',
    '# format = "json"                 # json | rss',
    '# kinds = ["movie", "series"]       # default both',
    '# cat = { movie = "201", series = "205" }',
    '# items = "torrents"              # json: dot path to the result array; omit when the body is the array',
    '# title = "name"                  # json: dot path in an item; rss: element name (default title)',
    '# hash = "infohash"               # or magnet = "..." / link = "..." (a .torrent URL); at least one',
    '# size = "size_bytes"             # bytes or "1.5 GiB"; rss default: <size> or enclosure length',
    '# seeders = "seeders"',
    "",
    "# ═══ Recommended ══════════════════════════════════════════════════════════",
    "",
    "[daemon]                          # `skoop daemon install` runs it; the web app lives on this address",
    'listen = "127.0.0.1:5700"',
    '# origins = ["https://skoop.example.com"]   # every address the web app is opened on, when behind a proxy',
    '# hook_url = "http://host.docker.internal:5700"   # what client hook scripts call, if not `listen`',
    "reconcile_min = 15                # safety-net pass for anything hooks and inotify missed",
    "",
    "# Told to rescan the moment a file lands. Without one, it notices on its own schedule.",
    ...(Object.keys(d.players).length
      ? Object.entries(d.players).flatMap(([n, v]) => table(`players.${n}`, v))
      : [
          "# [players.jellyfin]",
          '# url = "http://127.0.0.1:8096"',
          '# api_key = "..."',
          "# [players.plex]",
          '# url = "http://127.0.0.1:32400"',
          '# token = "..."',
        ]),
    "",
    "[metadata]                        # cinemeta and tvmaze need no key; keys add release dates (tmdb) and scores (omdb, mdblist)",
    'order = ["tmdb", "omdb", "mdblist", "tvmaze", "cinemeta"]',
    ...Object.entries(d.metadata).flatMap(([n, v]) => table(`metadata.${n}`, v)),
    ...(d.metadata.tmdb ? [] : ["# [metadata.tmdb]", '# api_key = "..."']),
    ...(d.metadata.omdb ? [] : ["# [metadata.omdb]", '# api_key = "..."']),
    "# [metadata.mdblist]",
    '# api_key = "..."',
    "",
    "# No [clients.*] needed: an engine (rqbit) inside the daemon downloads to ~/Downloads",
    "# ($SKOOP_HOME/downloads in Docker). An external client, when listed, is preferred.",
    ...Object.entries(d.clients).flatMap(([n, v]) => table(`clients.${n}`, v)),
    "# [clients.transmission]          # or [clients.qbittorrent]",
    '# url = "http://127.0.0.1:9091"',
    '# user = "..."',
    '# pass = "..."',
    "# [clients.builtin]",
    '# download_dir = "/srv/media/downloads"   # on the library\'s disk so imports hardlink',
    "# listen_port = 6881",
    "",
    "[enrich.subtitles]                # fetched after import once a provider key is set",
    'languages = ["en"]',
    "# sdh = false                     # also hearing-impaired subtitles; users can pick their own in the web app",
    "# [enrich.subtitles.subdl]",
    '# api_key = "..."                 # free at subdl.com',
    "# [enrich.subtitles.opensubtitles]",
    '# api_key = "..."                 # free consumer key at opensubtitles.com; ~20 downloads/day',
    '# user = "..."',
    '# pass = "..."',
    "",
    "# ═══ Defaults — tune when you disagree ════════════════════════════════════",
    "",
    "[handoff]",
    'strategy = "hardlink"             # hardlink (copy when the library is on another filesystem) | copy | move',
    "seed_ratio = 1                    # the torrent and its data are removed once reached",
    "",
    "[naming]",
    'preset = "jellyfin"               # jellyfin | plex; or set movie = "..." / episode = "..." templates',
    "",
    "[quality]",
    'profile = "uhd"                   # builtin: uhd (2160p first, HDR preferred) | hd (1080p first) | compact (x265, small); `skoop quality` lists them',
    "# Any profile key here tweaks the chosen profile for everything; [quality.movie] / [quality.episode] per kind.",
    "# Every preference is an ordered list, best first; a value missing from the list is rejected.",
    '# resolutions = ["2160p", "1080p", "720p"]',
    '# hdr = ["hdr", "dv+hdr", "sdr", "dv"]          # dv alone plays wrong on non-DV displays',
    '# codecs = ["x265", "x264", "av1"]',
    '# audio = ["en"]                                # tagged releases in other languages are penalised, untagged = original',
    '# bitrate = { "2160p" = { min = 6, max = 60 }, "1080p" = { min = 2, max = 25 } }   # Mbps',
    "# min_seeders = 5",
    "",
    "# Your own profiles start from `base` (default uhd) and override keys:",
    "# [quality.profiles.living-room]",
    '# base = "uhd"',
    '# audio = ["en", "nl"]',
    "",
    "# Pin a title to a profile: skoop quality pin <title> <profile>",
    "# [titles.tt0000002]",
    '# quality = "hd"',
    "",
    "[disk]",
    "min_free_gb = 20                  # must remain free in the download dir after a release is added",
    "",
    "[follow]",
    "# movie_wait_days = 60            # search a followed movie this long after cinemas when no digital date is known",
    "# check_hours = 6                 # hourly while something aired in the last 14 days",
    "# stale_days = 60                 # a follow wanting something this long is flagged by status and doctor",
    "",
    "[enrich]",
    "# deadline_days = 30              # stop retrying a missing subtitle after this",
    "# [enrich.trickplay]",
    "# enabled = true                  # seek previews for the web player; one ffmpeg pass per file",
    "",
  ].join("\n");

const write = (file: string, content: string): RA<void> =>
  attemptAsync(
    "init",
    mkdir(dirname(file), { recursive: true })
      .then(() => writeFile(file, content, { mode: 0o600 }))
      .then(() => chmod(file, 0o600)),
  );

const writeConfig = (d: Draft): RA<Config> => {
  const toml = render(d);
  return parseToml(toml)
    .andThen(parseConfig)
    .asyncAndThen((config) => write(paths.configFile, toml).map(() => config));
};

// Defaults plus whatever the filesystem suggests; SKOOP_* env does the rest.
// Also what the daemon writes when it starts without a config.
export const writeDefaults = (): RA<Config> =>
  guessLibrary().andThen((g) =>
    writeConfig({
      ...DEFAULTS,
      library: {
        movies: g.movies ? [g.movies] : DEFAULTS.library.movies,
        series: g.series ? [g.series] : DEFAULTS.library.series,
      },
    }),
  );

export const ensureConfig = (): RA<void> =>
  attemptAsync("init", Bun.file(paths.configFile).exists()).andThen((has) =>
    has
      ? okAsync(undefined)
      : writeDefaults().map(() => {
          console.error(`wrote ${paths.configFile} with defaults; edit it or set SKOOP_<SECTION>__<KEY> env`);
        }),
  );

// ---- hooks -----------------------------------------------------------------

const hooksOf = (config: Config) => buildAdapters(config).downloaders.map((d) => d.hook(hookUrl(config)));

const installHooks = (config: Config): RA<string[]> =>
  traverse(hooksOf(config), (h) => h.install()).map((xs) => xs.flat());

const removeHooks = (config: Config): RA<void> => traverse(hooksOf(config), (h) => h.uninstall()).map(() => undefined);

export const hooks: Command = {
  name: "hooks",
  summary: "(re)install torrent client hooks: import the moment a download finishes",
  description:
    "Points every configured client's on-complete hook at the daemon (daemon.hook_url, else daemon.listen). Without hooks, imports still happen: the daemon watches download dirs and reconciles on a timer.",
  run: (ctx) =>
    installHooks(ctx.config).map((scripts) => {
      for (const s of scripts) console.log(`hook installed: ${s}`);
      return EXIT.ok;
    }),
};

export const unhook: Command = {
  name: "unhook",
  summary: "disable the torrent client hooks and delete their scripts",
  run: (ctx) =>
    removeHooks(ctx.config).map(() => {
      console.log("hooks removed");
      return EXIT.ok;
    }),
};

// ---- the run ---------------------------------------------------------------

// What to do next, from the checks: the one thing that blocks `download` if any,
// otherwise the happy path.
const outro = (config: Config, checks: Check[]) => {
  const blocked = blockers(checks).map((check) => check.name);
  const web = publicUrl(config);
  if (blocked.includes("indexers"))
    return `next: add an indexer — ${web}/settings/indexers, or [indexers.*] in ${paths.configFile}`;
  if (blocked.length) return `next: fix ${blocked.join(", ")} in ${paths.configFile}, then skoop doctor`;
  return `next: skoop download "<title>"   ·   ${web}   ·   skoop library organize --dry-run`;
};

const interactive = (ctx: Ctx): RA<number> => {
  p.intro("skoop init");
  return attemptAsync("init", Bun.file(paths.configFile).exists())
    .andThen((has) => (has ? confirm(`${paths.configFile} exists. Overwrite?`, false) : okAsync(true)))
    .andThen((go) => (go ? okAsync(undefined) : err(fail("init", "kept existing config"))))
    .andThen(() => {
      step("Library", "required · where organized media goes");
      return guessLibrary().andThen(askLibrary);
    })
    .andThen((library) => {
      step("Indexers", "required · where releases are searched; none are bundled");
      return askIndexers().map((indexers) => ({ ...DEFAULTS, library, indexers }));
    })
    .andThen((d) => {
      step("Daemon", "recommended · imports, follows and the web app need it running");
      return confirm("Register it as a user service (systemd/launchd) and start it now?", true).andThen((daemon) =>
        (daemon ? confirm("Create the owner account for the web app now?", true) : okAsync(false)).map((claim) => ({
          ...d,
          daemon,
          claim,
        })),
      );
    })
    .andThen((d) => {
      step("Extras", "optional");
      return askExtras(d);
    })
    .andThen((d) => writeConfig(d).map((config) => ({ d, config })))
    .andThen(({ d, config }) => {
      p.log.success(`wrote ${paths.configFile}`);
      const registered = d.daemon
        ? installService({ ...ctx, config }, false).orElse((f) => {
            p.log.warn(`service not registered: ${f.message}`);
            return okAsync(EXIT.failure);
          })
        : okAsync(EXIT.ok);
      return registered.map(() => ({ d, config }));
    })
    .andThen(({ d, config }) =>
      (d.hooks ? installHooks(config) : okAsync<string[]>([])).map((scripts) => {
        for (const s of scripts) p.log.info(`hook installed: ${s}`);
        return { d, config };
      }),
    )
    .andThen(({ d, config }) =>
      (d.claim
        ? health({ ...ctx, config }).andThen((h) =>
            h
              ? askOwner({ ...ctx, config })
                  .map((line) => p.log.message(line))
                  .orElse((f) => okAsync(p.log.warn(`owner not created: ${f.message} — run skoop claim`)))
              : okAsync(p.log.warn("daemon not reachable yet — run skoop claim once it is")),
          )
        : okAsync(undefined)
      ).map(() => config),
    )
    .andThen((config) =>
      collectChecks({ ...ctx, config }).map((checks) => {
        const code = reportChecks(checks, false);
        p.outro(outro(config, checks));
        return code;
      }),
    );
};

// Non-interactive: defaults + SKOOP_* env, for Docker and scripts.
const headless = (ctx: Ctx): RA<number> =>
  writeDefaults()
    .andThen((config) => collectChecks({ ...ctx, config }))
    .map((checks) => reportChecks(checks, ctx.json));

export const init: Command = {
  name: "init",
  summary: "interactive setup: library, indexers, daemon, owner; ends with doctor",
  description:
    "Asks for what Skoop cannot work without (library folders, an indexer), then the recommended parts (daemon as a user service, owner account for the web app), then optional extras (torrent client, media server, metadata keys). Every connection is tested as you enter it. Writes a fully commented config.toml (chmod 600) and ends with doctor. With --yes (or no TTY) it writes defaults you can override via SKOOP_* env vars.",
  options: {
    yes: { type: "boolean", short: "y", default: false, description: "no prompts: defaults + env" },
  },
  needsConfig: false,
  examples: ["skoop init", "SKOOP_CLIENTS__TRANSMISSION__URL=http://tr:9091 skoop init --yes"],
  run: (ctx) => {
    if (ctx.flags.yes === true || !isTty()) return headless(ctx);
    return interactive(ctx).orElse((f) =>
      f.message === "cancelled" || f.message === "kept existing config" ? okAsync(EXIT.ok) : errAsync(f),
    );
  },
};
