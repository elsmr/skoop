<p align="center"><img src="docs/banner.svg" width="720" alt="skoop"></p>

<p align="center">A CLI for self-hosters that sits between a torrent client and Jellyfin/Plex.<br>
Search → download → clean → rename → in your library → your media server knows.</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#web-ui">Web UI</a> ·
  <a href="#development">Development</a>
</p>

```
skoop get "harbor lights 2017"
✓ job 4: Harbor.Lights.2017.1080p.WEB-DL.DDP5.1.H.264-GRP → transmission
# …download finishes…
# → Movies/Harbor Lights (2017) [imdbid-tt0000001]/Harbor Lights (2017).mkv
```

- Pick the **media**, not the torrent: metadata lookup (Cinemeta, TVmaze, TMDB, OMDB) resolves the title; a quality profile picks the release.
- **Import the moment the download finishes** — hardlinked into the library, so it keeps seeding with no extra disk. Torrent removed at your seed ratio.
- **Event-driven**: client hooks and inotify trigger imports; a slow reconcile pass is only the safety net.
- **Strict layout** Jellyfin and Plex both parse: `Title (Year) [imdbid-tt…]/`. Templates if you disagree.
- **`organize`** cleans an existing messy library the same way.
- Bring your own indexers: any Torznab endpoint, or any site with a JSON/RSS search API, mapped in config. None are bundled.

Single binary (Bun), SQLite state, TOML config. Linux and macOS.

## Install

From source (Bun ≥ 1.2):

```sh
bun install
bun run build            # → packages/cli/dist/skoop, a single binary, web UI included
sudo install packages/cli/dist/skoop /usr/local/bin/
skoop init
```

Docker: `docker build -t skoop .` then run with `-v <config>:/config -v <media>:<media> --network host`
(add `--device /dev/dri` for an Intel/AMD GPU, `--gpus all -e NVIDIA_DRIVER_CAPABILITIES=video,compute,utility` for NVIDIA; see `[hwaccel]`).
An empty `/config` gets a default `config.toml` on first start; set `SKOOP_LIBRARY__MOVIES` / `SKOOP_LIBRARY__SHOWS`
(or edit the file), open the web UI, claim it, and add an indexer under Settings › Indexers — the
library page lists whatever still blocks downloads until it is done.

## Quickstart

```sh
skoop init                       # library folders, an indexer, daemon + owner account, optional extras; tests each, writes config.toml
skoop get "quiet signal"         # a show: prompts for seasons (or --season 1,2 / --yes for all)
skoop follow "quiet signal"      # keep grabbing new episodes as they air; a movie once it is out
skoop status                     # daemon, jobs in flight, recent results (-w: live)
skoop enrich /media/Movies       # subtitles, seek previews and keyframe indexes for what you already have
skoop service install            # register the daemon (systemd user unit / launchd agent); init offers this
skoop claim                      # create the owner account for the web UI (Docker: docker exec -it skoop skoop claim); init offers this
skoop organize --dry-run         # what would change in your existing library
skoop organize                   # apply confident moves, review the rest (-y: no questions)
skoop doctor                     # every integration, live
```

Every command has `--help`. `skoop help --json` dumps the full command tree.

## How it works

```
get ──▶ metadata (IMDb id) ──▶ indexers ──▶ score vs quality profile ──▶ disk gate ──▶ client
                                                                                      │
daemon: client hook (curl) / inotify / reconcile timer ──▶ process ──▶ import ◀── download complete
                                                                 └─▶ hardlink|copy|move → library → player refresh
                                                        seed ratio reached ──▶ remove torrent + data
```

Job states: `downloading → imported → done`. `imported` means playable and still seeding.
Every transition is compare-and-set in SQLite, so hooks, inotify and the reconcile pass can race safely.

A **follow** is `get` that keeps running. The daemon re-checks it (hourly while something aired in the
last two weeks, every `follow.check_hours` otherwise), grabs the first release the profile accepts, and
marks it done when the scope is on disk (and, for open-ended scopes, the show has ended). Shows default
to new episodes only (`--from 3`, `--all`, `--season 2` widen that); `get` offers to follow a show that
is still running. A movie is not searched before its digital or disc release date (falling back to
`movie_wait_days` after the first release date when none is known), and movie releases must carry a
source tag, so mislabelled low-quality releases are rejected.
`follow ls` shows what each one waits for; `status` and `doctor` flag follows that have wanted
something for `stale_days` with nothing found.

## Configuration

`~/.config/skoop/config.toml` (or `$SKOOP_HOME/config.toml`). `init` writes a fully
commented one, starting with a `#:schema` line that gives Taplo-based editors (VS Code *Even
Better TOML*, Zed, Helix, Neovim) completion and hover docs from `schema/config.json` — generated
from the same validator the CLI uses (`bun run schema`). Any key:
`SKOOP_<SECTION>__<KEY>=value` in the environment.

Only two things are required: the two `[library]` folders and at least one indexer (Cinemeta
and TVmaze answer metadata without keys, the builtin engine downloads without a client). The
daemon is needed for imports, follows and the web UI; everything else is optional. `doctor`
marks what is still missing as *needed before skoop get works*, and the web UI's library page
says the same until it is fixed.

```toml
[library]
movies = "/media/Movies"
shows = "/media/Shows"

[handoff]
strategy = "hardlink"      # hardlink (falls back to copy across filesystems) | copy | move
seed_ratio = 1

[naming]
preset = "jellyfin"        # or plex; or your own:
# movie   = "{title | clean} ({year})/{title | clean} ({year}).{ext}"
# episode = "{show | clean}/Season {s00}/{show | clean} {s00e00}.{ext}"
# fields: title show year imdb tmdb tvdb season s00 episode e00 s00e00 episodeTitle ext
# filters: clean upper lower title kebab pad2

[quality]
profile = "uhd"                 # builtin: uhd | hd | compact — `skoop profile <name>` shows one
# any profile key here tweaks it globally; [quality.movie] / [quality.episode] per kind:
# resolutions = ["2160p", "1080p", "720p"]   ordered, best first; missing = rejected
# hdr         = ["hdr", "dv+hdr", "sdr", "dv"]
# codecs      = ["x265", "x264", "av1"]
# audio       = ["en"]                       untagged = original language; foreign-only tags penalised
# bitrate     = { "2160p" = { min = 6, max = 60 }, "1080p" = { min = 2, max = 25 } }   Mbps

[profiles.living-room]          # your own, layered on `base`
base = "uhd"
audio = ["en", "nl"]

[titles.tt0000002]              # per title: skoop profile "quiet signal" hd
profile = "hd"

[disk]
min_free_gb = 20

[metadata]
order = ["tmdb", "omdb", "mdblist", "tvmaze", "cinemeta"]   # keyless ones work without config
# [metadata.tmdb]  api_key = "…"
# [metadata.omdb]  api_key = "…"
# [metadata.mdblist]  api_key = "…"       # fresh IMDb and Rotten Tomatoes scores where OMDb has none

[indexers]                             # nothing is configured by default; add one or more of:
# [indexers.custom.example]            # any site with a JSON or RSS search API, mapped by field
# url = "https://indexer.example/search?q={query}&cat={cat}"   # {query}: the term; {cat}: from `cat` below
# format = "json"                      # json | rss
# kinds = ["movie", "show"]            # default both
# cat = { movie = "201", show = "205" }
# items = "torrents"                   # json: dot path to the result array; omit when the body is the array
# title = "name"                       # json: dot path in an item; rss: element name (default <title>)
# hash = "infohash"                    # at least one of hash | magnet | link (a .torrent URL)
# size = "size_bytes"                  # bytes or "1.5 GiB"; rss default <size> / enclosure length
# seeders = "seeders"
# trackers = ["udp://…/announce"]      # added to magnets built from a bare hash; DHT only when omitted
# [indexers.torznab.jackett]           # any Torznab/Newznab endpoint: Jackett, Prowlarr, private trackers
# url = "http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab"
# api_key = "…"

# No [clients.*] needed: a torrent engine (rqbit) inside the daemon downloads to
# ~/Downloads ($SKOOP_HOME/downloads in Docker). An external client, when listed, is preferred.
# [clients.transmission]                 # or [clients.qbittorrent]
# url = "http://127.0.0.1:9091"
# user = "…"
# pass = "…"
# [clients.builtin]
# download_dir = "/srv/media/downloads"  # on the library's disk so imports hardlink; listen_port = 6881 pins the peer port

[players.jellyfin]                     # or [players.plex] with token = "…"
url = "http://127.0.0.1:8096"
api_key = "…"

[follow]
# movie_wait_days = 60                 # days after the first release date before a followed movie is searched (no digital date known)
# check_hours = 6                      # between checks; hourly while something is fresh
# stale_days = 60

[enrich.subtitles]                     # after import, fetch subtitles the release lacks
languages = ["en"]                     # default; each user's own languages (web app) are fetched too; sidecar files and embedded tracks (ffprobe) count as present
# sdh = false                          # also fetch hearing-impaired (SDH) subtitles; each user can pick their own in the web app
[enrich.subtitles.subdl]  api_key = "…"          # free key at subdl.com
# [enrich.subtitles.opensubtitles]  api_key = "…"  user = "…"  pass = "…"   # ~20 downloads/day free

[enrich.trickplay]                     # seek-preview sheets for the web player; one keyframe-only ffmpeg pass per file
enabled = true                         # off by default; ~1 MB and a minute or two of one core per 4K feature
# interval = 15                        # seconds between thumbnails
# width = 240                          # thumbnail width; sheets are 10×10 (tile = 10), JPEG qscale 6 (quality)

[enrich.keyframes]                     # keyframe index the web player streams MKVs from (HLS); read from the file's own
# enabled = true                       # cues, else one ffprobe pass. On by default; the player asks for it on demand and
                                       # `skoop enrich <dir> --only keyframes` does the backlog

[enrich.skips]                         # where the intro and credits are: Skip intro in the player, Next episode in
# enabled = true                       # the credits, and the episode counted as watched. Named chapters first, then
# crowd = true                         # audio an episode shares with its neighbours (the first 5 and last 4 minutes of
                                       # each, decoded once, a few seconds per file), then skipdb.tv / theintrodb.org
                                       # times, believed only where this file cuts to black near them. Movies get the
                                       # first and last only.

[enrich.subtitle_timing]               # timing of each text subtitle against the dialogue, applied by default in the
# enabled = true                       # player (Timing shows it as auto; a manual nudge sits on top). Sidecars and
                                       # embedded text tracks; a constant offset and a framerate ratio (24 vs 23.976,
                                       # PAL). One audio-only decode per file, ~30 s of one core for a feature.

[hwaccel]                              # GPU decoding for whatever ffmpeg does on video frames (trickplay: ~10× on 4K HEVC)
# mode = "auto"                        # tries cuda, vaapi, qsv (Linux) or videotoolbox (macOS), keeps the first that opens;
                                       # off | cuda | vaapi | qsv | videotoolbox to force one. Anything that fails runs in
                                       # software and `doctor` says what to install, mount or chmod
# device = "/dev/dri/renderD128"       # with an explicit mode: render node (vaapi, qsv) or adapter index (cuda)
```

## Running as a service

`skoop service install` writes a user-level unit (`~/.config/systemd/user` on Linux,
`~/Library/LaunchAgents` on macOS) pointing at this binary and starts `skoop daemon`.
Nothing outside your home is touched, no root needed; `service uninstall` reverses it,
`service status` / `service logs` show what it is doing (`logs` also finds a container named
`skoop`, and renders the stored logfmt in colour on a terminal). On Linux run
`loginctl enable-linger` once so it survives logout. `init` offers this step.

Logs are logfmt when piped or under a service manager, coloured on a terminal; `FORCE_COLOR=1`
(or `docker run -t`) forces colour, `NO_COLOR=1` forbids it.

`packaging/skoop.service` remains as a hardened system-level template for a dedicated
`skoop` user sharing your media group; Docker uses `daemon` as the entrypoint.

Client hooks (`init --hooks`) make imports and seed cleanup instant. Each hook is a one-line
`curl` to the daemon's loopback listener (`daemon.listen`, default `127.0.0.1:5700`), so it
runs as the client's user or inside the client's container without access to your config or
database — set `daemon.hook_url` when the client cannot reach `127.0.0.1`. Without hooks the
daemon still imports via inotify on the download directory and reconciles every
`daemon.reconcile_min` minutes.

## Web UI

The daemon serves it at http://127.0.0.1:5700/ — it is inside the binary, nothing to install.

One screen: your library as a poster wall with year, runtime and IMDb/Rotten Tomatoes scores.
Downloads in flight sit in it as dimmed cards with a progress ring and become the real card
when they import. Click a title: *Play* opens it in your Jellyfin/Plex, *Download* picks the
release under a quality profile you can switch right there, *Auto-download* covers new
episodes (or a season, or a film once a good release exists), episodes show as on disk /
downloading / missing / not aired, and the title's downloads are listed with why anything
failed. The Downloads panel (top right) is `status` for the web. ⌘K searches your library and
the metadata providers in one box; `?` lists every shortcut.

The JSON API it talks to is on the same listener: `/api/status`, `/api/library`, `/api/items/<imdb>`,
`/api/jobs`, `/api/follows`, and `/events` (SSE).

The daemon is its own OAuth 2.1 / OpenID Connect server. A fresh install has no accounts:
`skoop claim` creates the **owner** from the terminal (in Docker, `docker exec -it skoop skoop
claim`), or the daemon's startup log and `skoop status` show a setup code that the first visitor
enters at `/claim` to do the same from a browser. Roles — **viewer** (browse,
play), **manager** (add and remove downloads, follows, titles), **owner** (users, settings) — are
bundles of scopes (`library:read`, `jobs:write`, `users:write`, …); every route names the one it
needs, and a token never carries more than its user's role allows. The web app is a public PKCE
client; `skoop` on the same machine is a confidential client whose secret lives in the data dir.
OpenID Connect discovery needs HTTPS or `localhost`. Behind a reverse proxy, or when the app is
opened on more than one address, list them all: `daemon.origins = ["https://skoop.example.com",
"http://192.168.1.7:5700"]`. The daemon then honours the proxy's `X-Forwarded-Host`/`-Proto` and
refuses any other host, which also shuts out DNS rebinding. Each origin is its own issuer: sign
in once per address. `/health`, client hook pings and poster images stay unauthenticated.

A device without a keyboard (the TV app) signs in with a code: it shows one, you open **⋯ → Sign
in a TV** in the web app, type it, and the device gets a session as you, with your role (RFC 8628
device authorization; `skoop-tv` is a public client). The address the device connects to must be
one the daemon accepts — anything when `daemon.origins` is unset, otherwise a listed one.

### Playing in the browser and on a TV

MP4s the browser can decode play as they are. Anything else — MKVs, E-AC-3, DTS — is served as
HLS: the daemon remuxes on the fly (video copied, audio to AAC only when the browser cannot
decode it), cut into segments on the file's keyframes, which is why every file gets a keyframe
index (`[enrich.keyframes]`; the player builds one on first play if it is missing, and shows the
title as *indexing* on its card and in Downloads until then). Subtitles ride along as HLS
renditions: text tracks only, styled by the TV, not by skoop.

Every signed-in user has their own positions and watched marks. The player reports as it goes,
the title page resumes and offers the next episode, and `[enrich.skips]` gives the player a
*Skip intro* button and a *Next episode* countdown in the credits (only where the daemon is sure
of them; a crowd-sourced guess gets the button without the clock).

**Chromecast**: the daemon is the sender. It finds Cast devices over mDNS on its own network
and hands the TV the same HLS or MP4 URL the page would play, so the Cast button works from any
browser and no Google script is loaded. The TV fetches the stream from the daemon's own address
on the interface that reached it, over plain HTTP, whatever address the browser is on — so the
video never detours through a reverse proxy. In Docker `--network host` is what lets it
hear mDNS. **AirPlay** uses Safari's own picker, since Safari plays HLS natively.

On the TV skoop runs its own receiver (`packages/receiver`): subtitles drawn the way the web
player draws them — same presets, size, timing offset, HDR variant, PGS — and the daemon learns
which codecs the TV decodes, so E-AC-3 or TrueHD stays as it is instead of being remuxed to AAC.

## For scripts and agents

- `--json` on every data command; stable field names.
- `--yes` / `--season` / `--imdb` remove every prompt. Without a TTY the CLI never waits:
  an ambiguous request exits **3** with the candidates in the output.
- Exit codes: `0` ok · `1` failure · `2` usage · `3` a choice is needed.
- `skoop help --json` describes all commands, options and exit codes.

## Status

v0.1. Tested end to end with Transmission + Jellyfin on Linux. qBittorrent, Plex,
TMDB, OMDB and Torznab adapters are written against their documented APIs and need
real-world confirmation. Windows is not supported.

Roadmap: stall fallback (re-pick when a download stalls), notifications (webhook / Apprise),
quality upgrades.

## Development

```sh
bun install
bun run dev <command>     # bun --watch, state in packages/cli/.dev
bun run check             # every package: oxlint + oxfmt + tsc + tests
bun run dev:web           # UI with HMR on :5173 (open by IP, not hostname), /api and /events proxied to SKOOP_DAEMON
bun run dev:stack         # everything from source, reloading on edit: fake providers, throwaway home, seeded fictional library, dev/dev-password, UI on :5173 (PORT=)
bun run dev:docker        # the same on the image's Debian + ffmpeg, sources synced in by compose watch
bun run build:web         # packages/web/dist; `bun run dev daemon` serves it once it exists, API only before
bun run e2e               # black-box: builds, then the binary against fake providers (needs glibc ≥ 2.38, ffmpeg, Chromium)
bun run e2e:docker        # the same inside the Playwright image, for hosts that lack any of those
bun run bench             # parsers and ffmpeg passes on synthetic fixtures; CI tracks p50 per push to main
```

`e2e/` drives the real binary and a real daemon end to end: one `Bun.serve` stands in for Cinemeta
and a Torznab indexer (`SKOOP_E2E_UPSTREAM` points `adapters/http.ts` at it), an in-process rqbit
session seeds a two-second Matroska, and the builtin client downloads it. CI runs `check` and `e2e`
on every push to main and every PR.

Releases are built by `packaging/release.sh [version]` — four binaries (`linux`/`darwin` × `x64`/`arm64`)
and `SHA256SUMS` in `packages/cli/dist/release`, cross-compiled on whatever host runs it. The
`release` workflow runs the same script by hand (`workflow_dispatch`) and publishes nothing unless
`publish` is ticked, and then only a draft release and a private ghcr.io image. To test each channel
without publishing anything:

```sh
packaging/release.sh                                          # the tarballs; run a Linux one under debian:trixie-slim to check it
docker run -d -p 5000:5000 registry:2                         # a throwaway registry, then the multi-arch image against it:
docker buildx build --platform linux/amd64,linux/arm64 --push -t localhost:5000/skoop:dev .
```

A Bun workspace. `packages/core` is the library; `packages/cli` is the binary and the only thing
that talks to a terminal; `packages/api` is everything the daemon serves over HTTP; `packages/web` is the React UI (shadcn, motion), built
with Bun's bundler into static files the cli binary embeds and `@skoop/api` serves from memory. Inside core, directories are layers, and oxlint (`overrides` in
`.oxlintrc.json`) refuses imports that point the wrong way:

```
result · types · config   shared by everyone
vocabulary/               pure: parse, match, naming, quality
plan/                     pure + filesystem: import, organize, library, search, wants, scope, subtitles, trickplay, disk
db/                       bun:sqlite; schema.ts (drizzle, the source for migrations and row types); knows only result and types
adapters/                 one file per provider or external binary (ffprobe, ffmpeg); may use vocabulary and plan, never db or flow
flow/                     metadata, enrich, follow, pipeline — where db, plan and adapters meet
index.ts                  the public surface cli and api import
```

The daemon's whole HTTP surface — `/health`, `/hooks`, `/api`, `/events`, the web app — is `@skoop/api`;
`skoop daemon` only boots the pipeline, watches directories, runs the timer and calls `Bun.serve` on it.

Errors are values (`neverthrow`); `throw` only exists inside `result.ts`. Anything that arrives as
bytes (HTTP body, SQLite row, TOML) goes through a valibot schema before it gets a type.

## Legal

skoop ships no indexers and no content. It is for media you have the right to download and store;
what you point it at is your responsibility. This product uses the TMDB API but is not endorsed or
certified by TMDB.

MIT.
