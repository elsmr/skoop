import { chmod, mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as p from "@clack/prompts";
import {
  attemptAsync,
  buildAdapters,
  type Check,
  type Config,
  err,
  errAsync,
  fail,
  fromSafe,
  hookUrl,
  okAsync,
  parseConfig,
  parseToml,
  paths,
  type RA,
  SCHEMA_URL,
  traverse,
} from "@skoop/core";
import { collectChecks, reportChecks } from "./doctor";
import { type Command, type Ctx, EXIT } from "./main";
import { confirm, isTty, password, pick, text } from "./prompt";
import { service } from "./service";

type Draft = {
  library: { movies: string; shows: string };
  handoff: { strategy: "hardlink" | "copy" | "move"; seed_ratio: number };
  clients: Record<string, Record<string, string>>;
  players: Record<string, Record<string, string>>;
  metadata: { tmdb?: { api_key: string }; omdb?: { api_key: string } };
  hooks: boolean;
  daemon: boolean;
};

type Guess = { movies?: string; shows?: string };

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
      return movies || shows ? { movies: movies && join(root, movies), shows: shows && join(root, shows) } : undefined;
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

const validatePath = (v: string) => (v.startsWith("/") ? undefined : "absolute path please");

const askLibrary = (guess: { movies?: string; shows?: string }) =>
  text("Movies directory", {
    initialValue: guess.movies,
    placeholder: "/srv/media/Movies",
    validate: validatePath,
  }).andThen((movies) =>
    text("Shows directory", {
      initialValue: guess.shows,
      placeholder: "/srv/media/Series",
      validate: validatePath,
    }).map((shows) => ({ movies, shows })),
  );

const testClient = (name: string, cfg: { url: string; user?: string; pass?: string }): RA<Check> =>
  parseConfig({ library: { movies: "/", shows: "/" }, clients: { [name]: cfg } }).asyncAndThen((config) => {
    const [client] = buildAdapters(config).downloaders;
    return client ? fromSafe(client.test()) : errAsync(fail("init", `unknown client ${name}`));
  });

// Ask, test, and on failure offer to retry or skip; the adapter's own test()
// is the source of truth, init adds no client-specific code.
const askClient = (): RA<Draft["clients"]> =>
  fromSafe(Promise.all([probe("http://127.0.0.1:9091"), probe("http://127.0.0.1:8080/api/v2/app/version")])).andThen(
    ([tr, qb]) =>
      pick<string | undefined>("Torrent client", [
        { value: "transmission", label: "Transmission", hint: tr ? "found on :9091" : undefined },
        { value: "qbittorrent", label: "qBittorrent", hint: qb ? "found on :8080" : undefined },
        { value: "builtin", label: "Builtin", hint: "runs inside the skoop daemon, nothing else to install" },
        { value: undefined, label: "skip for now" },
      ]).andThen((name): RA<Draft["clients"]> => {
        if (!name) return okAsync({});
        if (name === "builtin")
          return text("Download directory", { placeholder: "/srv/media/downloads", validate: validatePath }).map(
            (download_dir) => ({ builtin: { download_dir } }),
          );
        const defaults = name === "transmission" ? "http://127.0.0.1:9091" : "http://127.0.0.1:8080";
        const attempt = (): RA<Draft["clients"]> =>
          text("URL", { initialValue: defaults })
            .andThen((url) =>
              text("Username (empty if none)").andThen((user) =>
                user ? password("Password").map((pass) => ({ url, user, pass })) : okAsync({ url }),
              ),
            )
            .andThen((cfg) =>
              testClient(name, cfg).andThen((check) => {
                p.log[check.ok ? "success" : "error"](`${check.name}: ${check.detail}`);
                if (check.ok) return okAsync({ [name]: cfg });
                return pick<"retry" | "keep" | "skip">("Connection failed", [
                  { value: "retry", label: "retry" },
                  { value: "keep", label: "keep these settings anyway" },
                  { value: "skip", label: "skip the client" },
                ]).andThen((c) => (c === "retry" ? attempt() : okAsync(c === "keep" ? { [name]: cfg } : {})));
              }),
            );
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
      { value: undefined, label: "none (rely on folder watching)" },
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
  confirm("Add a TMDB or OMDB key? (optional; Cinemeta and TVmaze work without keys)", false).andThen((yes) => {
    if (!yes) return okAsync({});
    return text("TMDB API key or v4 read token (empty to skip)").andThen((tmdb) =>
      text("OMDB API key (empty to skip)").map((omdb) => ({
        ...(tmdb ? { tmdb: { api_key: tmdb } } : {}),
        ...(omdb ? { omdb: { api_key: omdb } } : {}),
      })),
    );
  });

const askHandoff = (): RA<Draft["handoff"]> =>
  pick<Draft["handoff"]["strategy"]>("When a download finishes", [
    {
      value: "hardlink",
      label: "hardlink into the library, keep seeding",
      hint: "instant, no extra disk; copies if on another filesystem",
    },
    {
      value: "move",
      label: "move into the library after the seed ratio is reached",
      hint: "no seeding from the library",
    },
  ]).andThen((strategy) =>
    text("Seed ratio before the torrent is removed", { initialValue: "1" }).map((r) => ({
      strategy,
      seed_ratio: Number(r) || 1,
    })),
  );

const render = (d: Draft): string =>
  [
    `#:schema ${SCHEMA_URL}`,
    "# skoop configuration — https://github.com/elsmr/skoop  (the line above gives editors completion via Taplo)",
    "# Any key can be overridden with SKOOP_<SECTION>__<KEY>, e.g. SKOOP_CLIENTS__TRANSMISSION__PASS",
    "",
    "[library]",
    `movies = ${JSON.stringify(d.library.movies)}`,
    `shows = ${JSON.stringify(d.library.shows)}`,
    "",
    "[handoff]",
    `strategy = ${JSON.stringify(d.handoff.strategy)}   # hardlink | copy | move`,
    `seed_ratio = ${d.handoff.seed_ratio}`,
    "",
    "[naming]",
    'preset = "jellyfin"   # jellyfin | plex; or set movie = "..." / episode = "..." templates',
    "",
    "[quality]",
    'profile = "uhd"   # builtin: uhd (2160p first, HDR preferred) | hd (1080p first) | compact (x265, small); `skoop profile` lists them',
    "# Any profile key here tweaks the chosen profile for everything; [quality.movie] / [quality.episode] per kind.",
    "# Every preference is an ordered list, best first; a value missing from the list is rejected (sources: no bonus).",
    '# resolutions = ["2160p", "1080p", "720p"]',
    '# hdr = ["hdr", "dv+hdr", "sdr", "dv"]          # dv alone plays wrong on non-DV displays',
    '# codecs = ["x265", "x264", "av1"]',
    '# audio = ["en"]                                # tagged releases in other languages are penalised, untagged = original',
    '# bitrate = { "2160p" = { min = 6, max = 60 }, "1080p" = { min = 2, max = 25 } }   # Mbps, higher within the window wins',
    "# min_seeders = 5",
    "",
    "# Your own profiles start from `base` (default uhd) and override keys:",
    "# [profiles.living-room]",
    '# base = "uhd"',
    '# audio = ["en", "nl"]',
    "",
    "# Pin a title to a profile: skoop profile <title> <profile>",
    "# [titles.tt0000002]",
    '# profile = "hd"',
    "",
    "[disk]",
    "min_free_gb = 20",
    "",
    "[daemon]",
    'listen = "127.0.0.1:7788"        # hook pings and health; `skoop service install` runs it',
    '# hook_url = "http://host.docker.internal:7788"   # what client hook scripts call, if not `listen`',
    "reconcile_min = 15                # safety-net pass for anything hooks and inotify missed",
    "",
    "[metadata]",
    'order = ["tmdb", "omdb", "tvmaze", "cinemeta"]   # keyless providers are skipped when unavailable',
    ...Object.entries(d.metadata).flatMap(([n, v]) => [
      "",
      `[metadata.${n}]`,
      `api_key = ${JSON.stringify(v.api_key)}`,
    ]),
    "",
    "[follow]",
    "# movie_wait_days = 60             # search a followed movie this long after cinemas when no digital date is known",
    "# check_hours = 6                  # hourly while something aired in the last 14 days",
    "",
    "[enrich]",
    "# deadline_days = 30               # stop retrying a missing subtitle after this",
    "[enrich.subtitles]",
    'languages = ["en"]                # fetched after import once a provider key is set below',
    '# providers = ["subdl", "opensubtitles"]',
    "# sdh = false                     # also fetch hearing-impaired (SDH) subtitles; users can pick their own in the web app",
    "# [enrich.subtitles.subdl]",
    '# api_key = "..."                  # free at subdl.com',
    "# [enrich.subtitles.opensubtitles]",
    '# api_key = "..."                  # free consumer key at opensubtitles.com; ~20 downloads/day',
    '# user = "..."',
    '# pass = "..."',
    "",
    "[indexers]                        # none configured: `skoop get` finds nothing until you add one",
    "# Any site with a JSON or RSS search API, one table per site:",
    "# [indexers.custom.example]",
    '# url = "https://indexer.example/search?q={query}&cat={cat}"   # {query} is the term; {cat} comes from `cat`',
    '# format = "json"                 # json | rss',
    '# cat = { movie = "201", show = "205" }',
    '# items = "torrents"              # json: dot path to the result array',
    '# title = "name"                  # json: dot path in an item; rss: element name',
    '# hash = "infohash"               # or magnet = "..." / link = "..." (a .torrent URL)',
    '# size = "size_bytes"',
    '# seeders = "seeders"',
    "# Or a Torznab endpoint (Jackett, Prowlarr, private trackers):",
    "# [indexers.torznab.jackett]",
    '# url = "http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab"',
    '# api_key = "..."',
    ...Object.entries(d.clients).flatMap(([n, v]) => [
      "",
      `[clients.${n}]`,
      ...Object.entries(v).map(([k, val]) => `${k} = ${JSON.stringify(val)}`),
    ]),
    ...Object.entries(d.players).flatMap(([n, v]) => [
      "",
      `[players.${n}]`,
      ...Object.entries(v).map(([k, val]) => `${k} = ${JSON.stringify(val)}`),
    ]),
    "",
  ].join("\n");

const write = (file: string, content: string): RA<void> =>
  attemptAsync(
    "init",
    mkdir(dirname(file), { recursive: true })
      .then(() => writeFile(file, content, { mode: 0o600 }))
      .then(() => chmod(file, 0o600)),
  );

const hooksOf = (config: Config) => buildAdapters(config).downloaders.map((d) => d.hook(hookUrl(config)));

const installHooks = (config: Config): RA<string[]> =>
  traverse(hooksOf(config), (h) => h.install()).map((xs) => xs.flat());

const removeHooks = (config: Config): RA<void> => traverse(hooksOf(config), (h) => h.uninstall()).map(() => undefined);

const loadConfigFile = () =>
  attemptAsync("init", Bun.file(paths.configFile).text()).andThen(parseToml).andThen(parseConfig);

const interactive = (ctx: Ctx): RA<number> => {
  p.intro("skoop init");
  return attemptAsync("init", Bun.file(paths.configFile).exists())
    .andThen((has) => (has ? confirm(`${paths.configFile} exists. Overwrite?`, false) : okAsync(true)))
    .andThen((go) => (go ? okAsync(undefined) : err(fail("init", "kept existing config"))))
    .andThen(() => guessLibrary().andThen(askLibrary))
    .andThen((library) => askHandoff().map((handoff) => ({ library, handoff })))
    .andThen((d) => askClient().map((clients) => ({ ...d, clients })))
    .andThen((d) => askPlayer().map((players) => ({ ...d, players })))
    .andThen((d) => askKeys().map((metadata) => ({ ...d, metadata })))
    .andThen((d) =>
      confirm("Register the background daemon as a user service (systemd/launchd)? Imports need it.", true).map(
        (daemon) => ({ ...d, daemon }),
      ),
    )
    .andThen((d) =>
      Object.keys(d.clients).some((n) => n !== "builtin")
        ? confirm("Install client hooks for instant imports? (a one-line curl to the daemon)", true).map((hooks) => ({
            ...d,
            hooks,
          }))
        : okAsync({ ...d, hooks: false }),
    )
    .andThen((d) => {
      const toml = render(d);
      return parseToml(toml)
        .andThen(parseConfig)
        .asyncAndThen((config) => write(paths.configFile, toml).map(() => ({ d, config })));
    })
    .andThen(({ d, config }) => {
      p.log.success(`wrote ${paths.configFile}`);
      const registered = d.daemon
        ? service.run({ ...ctx, config, positionals: ["install"], flags: {} }).orElse((f) => {
            p.log.warn(`service not registered: ${f.message}`);
            return okAsync(EXIT.failure);
          })
        : okAsync(EXIT.ok);
      return registered.map(() => ({ d, config }));
    })
    .andThen(({ d, config }) =>
      (d.hooks ? installHooks(config) : okAsync<string[]>([])).map((scripts) => ({ config, scripts })),
    )
    .andThen(({ config, scripts }) => {
      for (const s of scripts) p.log.info(`hook installed: ${s}`);
      return collectChecks({ ...ctx, config }).map((checks) => {
        const code = reportChecks(checks, false);
        p.outro(`next: skoop get "<title>"   ·   skoop organize --dry-run   ·   skoop service status`);
        return code;
      });
    });
};

// Non-interactive: defaults + SKOOP_* env, for Docker and scripts.
const headless = (ctx: Ctx): RA<number> =>
  guessLibrary().andThen((g) => {
    const d: Draft = {
      library: { movies: g.movies ?? "/media/Movies", shows: g.shows ?? "/media/Shows" },
      handoff: { strategy: "hardlink", seed_ratio: 1 },
      clients: {},
      players: {},
      metadata: {},
      hooks: false,
      daemon: false,
    };
    const toml = render(d);
    return write(paths.configFile, toml)
      .andThen(() => parseToml(toml))
      .andThen(parseConfig)
      .andThen((config) => collectChecks({ ...ctx, config }))
      .map((checks) => reportChecks(checks, ctx.json));
  });

export const init: Command = {
  name: "init",
  summary: "interactive setup: library, client, media server, keys; writes config and runs doctor",
  description:
    "Detects local services, tests every connection you enter, writes a fully commented config.toml (chmod 600), registers the daemon as a user service and installs client completion hooks (curl pings to the daemon) if you say yes. With --yes (or no TTY) it writes defaults you can override via SKOOP_* env vars.",
  options: {
    yes: { type: "boolean", short: "y", default: false, description: "no prompts: defaults + env" },
    hooks: {
      type: "boolean",
      default: false,
      description: "(re)install client hooks using the existing config, nothing else",
    },
    "remove-hooks": {
      type: "boolean",
      default: false,
      description: "disable the client hooks and delete the scripts, nothing else",
    },
  },
  needsConfig: false,
  examples: ["skoop init", "SKOOP_CLIENTS__TRANSMISSION__URL=http://tr:9091 skoop init --yes", "skoop init --hooks"],
  run: (ctx) => {
    if (ctx.flags.hooks === true)
      return loadConfigFile()
        .andThen(installHooks)
        .map((scripts) => {
          for (const s of scripts) console.log(`hook installed: ${s}`);
          return EXIT.ok;
        });
    if (ctx.flags["remove-hooks"] === true)
      return loadConfigFile()
        .andThen(removeHooks)
        .map(() => {
          console.log("hooks removed");
          return EXIT.ok;
        });
    if (ctx.flags.yes === true || !isTty()) return headless(ctx);
    return interactive(ctx).orElse((f) =>
      f.message === "cancelled" || f.message === "kept existing config" ? okAsync(EXIT.ok) : errAsync(f),
    );
  },
};
