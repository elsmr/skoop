<p align="center"><img src="docs/banner.svg" width="720" alt="skoop"></p>

<p align="center">A self-hosted media center with downloads built in.<br>
Find a title, skoop fetches it, files it and plays it in the browser, on your TV or over Chromecast.</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#requirements">Requirements</a> ·
  <a href="#install">Install</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#web-app">Web app</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#development">Development</a>
</p>

skoop does the whole path in one install: your library, a player for every screen, accounts with
their own watch state, and the downloads that fill the library. It searches your indexers, and a
built-in torrent engine fetches the release your quality profile prefers. The file lands in the
library as soon as it is complete, with subtitles, seek previews and intro markers. You don't need
a separate torrent client, media server or *arr stack, though skoop works with Transmission,
qBittorrent, Jellyfin and Plex if you already run them.

skoop is one binary (Bun) with SQLite state and a TOML config, on Linux and macOS (Windows is
experimental, see [Status](#status)). You drive it from the web app, the Android TV app or the CLI.

## Features

**Watching**

- **The web app** is served by the daemon itself: your library as a poster wall with scores, a page
  per title with seasons and episodes, ⌘K search, and a keyboard shortcut for nearly everything.
- **A player for any file.** MP4s play as they are, and MKV, E-AC-3 and DTS are remuxed to HLS on
  the fly. It resumes where you stopped, offers *Skip intro* and a *Next episode* countdown, shows
  seek previews, and draws subtitles in your style and with their timing synced to the dialogue.
- **An Android TV app** (`packages/tv`) with shelves, title pages, a native player and the home
  screen's Watch Next row. It finds the daemon on the network and signs in with a code.
- **Chromecast** from any browser: the daemon is the sender and skoop's own receiver runs on the TV,
  passing E-AC-3 and TrueHD through when the TV can decode them. **AirPlay** works through Safari.
- **Accounts**: viewer, manager and owner, each with their own positions, watched marks and
  subtitle preferences. The daemon is its own OAuth 2.1 / OpenID Connect server.

**Getting media**

- **Add a title, not a torrent.** Search the catalogue (Cinemeta, TVmaze, TMDB, OMDb, MDBList),
  pick a movie, a series or some seasons, and a quality profile (`uhd`, `hd`, `compact` or your
  own) picks the release. You can choose the release yourself instead.
- **Auto-download** keeps a title wanted: new episodes as they air, and a movie once its digital
  or disc release is out, which keeps cams out.
- **The torrent engine is built in** (rqbit). Downloads show live on their posters, and each one
  opens to its files, peers and trackers. Transmission or qBittorrent take over when you configure
  them.
- **Bring your own indexers**: any Torznab/Newznab endpoint (Jackett, Prowlarr, private trackers), or
  any site with a JSON/RSS search API, mapped field by field. skoop bundles none.
- A disk-space gate, a pinned quality per title, and an extra tracker list for bare info hashes.

**Your library**

- **Ready as soon as a file finishes.** Files are hardlinked into the library, so they keep seeding
  without using more disk, and the torrent goes at your seed ratio. A season pack's episodes become
  playable one by one as each completes.
- **Several drives**: give a kind a list of folders and a title is read from all of them, a show
  split across two drives included. A download goes where there is room, preferring the drive that
  already holds the title, then one it can hardlink to. While a drive is unplugged, nothing on it is
  fetched again: downloads for a title wait until every folder of its kind can be read.
- **Enrichment** after import: missing subtitles (SubDL, OpenSubtitles), subtitle timing, seek-preview
  thumbnails, keyframe indexes, and where the intro and credits start. `[hwaccel]` uses the GPU when
  one is there.
- **Plain folders**: `Title (Year) [imdbid-tt…]/`, a layout Jellyfin and Plex parse too, so the
  files stay usable without skoop. `library organize` puts an existing library into this layout, and
  `library import` brings users and watch state over from Jellyfin.

**Running it**

- A user service (systemd or launchd) without root, or a Docker image with ffmpeg built in.
- First-run setup works in the browser or with `skoop init`, and `doctor` checks every integration
  live.
- Logs carry a trace id per request. Traces, metrics and logs go to OpenTelemetry when
  `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- The CLI is scriptable: `--json` everywhere, no prompts without a TTY, and stable exit codes.

## Requirements

**You provide:**

- **A machine on the same network as your TVs**, running Linux or macOS. The TV app and Chromecast
  find skoop over mDNS, which in Docker needs host networking: use Docker on Linux, the binary on
  a Mac.
- **Disk space for the library and downloads, on one filesystem**, so finished downloads are
  hardlinked into the library instead of copied. A download is refused when it would leave less
  than `disk.min_free_gb` (20 GB) free.
- **At least one indexer**, where skoop searches for releases. skoop ships none. Use a Torznab
  feed from Jackett or Prowlarr, or any site with a JSON or RSS search API, mapped field by field
  under Settings › Indexers. Which sites you use is up to you.
- **Trackers**, only if an indexer returns bare info hashes instead of magnets: list announce URLs
  under Settings › Trackers. Without them those downloads find peers through DHT alone.

**Built in:** the torrent engine (Transmission or qBittorrent can replace it), metadata from
Cinemeta and TVmaze without keys, and ffmpeg in the Docker image.

**Optional:** API keys for TMDB, OMDb or MDBList (better metadata and scores) and SubDL or
OpenSubtitles (subtitles), a forwarded peer port (`clients.builtin.listen_port`) for faster
downloads, a GPU for previews, and a reverse proxy for access from outside the house.

**To watch:** any browser, the [Android TV app](#installing-the-tv-app) on Android TV or Google TV
(Android 8+), or any Chromecast or Google TV.

## Install

### Docker Compose

The image includes ffmpeg; nothing else is needed on the host.

```sh
git clone https://github.com/elsmr/skoop && cd skoop
cp .env.example .env             # set CONFIG_DIR and MEDIA_DIR; the rest is optional
mkdir -p /srv/skoop /srv/media/Movies /srv/media/Series
docker compose up -d             # or --profile jackett up -d, to run Jackett beside it
```

Then open `http://<host>:5700/`:

1. **Claim the install.** The setup code is in `docker logs skoop`, or create the owner from the
   terminal with `docker exec -it skoop skoop claim`.
2. **Add an indexer** under Settings › Indexers. The library page lists whatever still blocks
   downloads.
3. **Add a title** (`a`).

Compose pulls the published image, or builds it from the checkout (several minutes) when it
cannot. `compose.yml` uses host networking for mDNS, and puts downloads in `downloads/` under
`MEDIA_DIR`, beside the library. Every `SKOOP_<SECTION>__<KEY>` line in `.env` sets that config
key; `.env.example` lists the useful ones, including an indexer from the optional Jackett. You can
also edit `config.toml` in `CONFIG_DIR` or use Settings in the web app. For a GPU, uncomment the
Intel/AMD or NVIDIA block (see `[hwaccel]`). To update: `docker compose pull && docker compose up -d`.

The container runs as root unless `.env` sets `PUID` and `PGID`; that user must be able to write
both folders.

### From source

You need Bun ≥ 1.4 and a Rust toolchain for the torrent engine. ffmpeg is needed for streaming
anything but browser-ready MP4s, and for previews, embedded subtitles and skip detection.

```sh
bun install
bun run build:rqbit      # the torrent engine's native addon
bun run build            # → packages/cli/dist/skoop, one binary with the web app inside
install -m 755 packages/cli/dist/skoop ~/.local/bin/
skoop init               # library folders, an indexer, the owner account, the daemon as a user service
```

### Release binaries

`packaging/release.sh` builds tarballs for `linux`/`darwin` × `x64`/`arm64`, an experimental
`skoop-windows-x64.zip` and a Homebrew formula, and the `release` workflow also pushes a
multi-arch image to ghcr.io. While the repository is private, so are its releases. From a
release, `packaging/install.sh` installs the right tarball into `~/.local/bin`:

```sh
curl -fsSL https://raw.githubusercontent.com/elsmr/skoop/main/packaging/install.sh | sh
```

## Quickstart

Most of skoop is in the web app: add titles, turn on auto-download, watch, and manage users and
settings. The CLI does the same from a terminal (in Docker, prefix commands with
`docker exec -it skoop`):

```sh
skoop download "quiet signal"    # a series: prompts for seasons (or --season 1,2 / --yes for all)
skoop follow "quiet signal"      # auto-download: new episodes as they air; a movie once it is out
skoop status                     # daemon, downloads in flight, recent results (-w: live)
skoop download ls                # every download; `download show <id>` for one in full
skoop library ls                 # what is on disk, with the IMDb id every command takes in place of a title
skoop library enrich /media      # subtitles, seek previews and keyframe indexes for what you already have
skoop library organize --dry-run # what would change to bring an existing library into skoop's layout
skoop library import             # users and watch state from Jellyfin, once
skoop quality pin "quiet signal" hd
skoop claim                      # create the owner account, or show the setup code
skoop doctor                     # every integration, live
```

Every command has `--help`, and `skoop help --json` dumps the full command tree.

## Web app

The daemon serves the web app at http://127.0.0.1:5700/. It is built into the binary, so there is
nothing else to install.

- **Library**: your titles as a poster wall with year, runtime and IMDb/Rotten Tomatoes scores,
  filtered by All / Movies / Series. A title that is still downloading shows a bar at the foot of
  its poster with what is coming, the percent, rate and time left, or that it is paused or
  stalled. A season pack's card counts how many of its episodes are ready.
- **Title page**: *Play*, *Download* (pick the release under a quality profile you can switch right
  there), and *Auto-download* for new episodes, a season, or a movie once a good release exists.
  Episodes show as on disk, downloading (with their own progress), missing or not aired. A season
  can be deleted: its files, its empty folder and the downloads bringing it. The title's downloads
  are listed with the reason for any failure.
- **Add** (`a`): search the catalogue, and open a result for seasons, quality and releases, or
  download a movie straight from the list.
- **Activity** (`d`): `status` for the web. Open a download to see its files, peers and trackers.
- **Settings**: per browser (general, subtitle style), per account (devices signed in as you), and
  for the owner: library, downloads, indexers, trackers, system and users.
- ⌘K searches your library and the metadata providers in one box, and `?` lists every shortcut.

The JSON API it talks to is on the same listener: `/api/status`, `/api/library`, `/api/items/<imdb>`,
`/api/downloads`, `/api/follows`, and `/events` (SSE). Its shapes are valibot schemas in
`packages/contract`.

### Accounts

The daemon is its own OAuth 2.1 / OpenID Connect server. A fresh install has no accounts. You can
create the **owner** from the terminal with `skoop claim` (in Docker, `docker exec -it skoop skoop
claim`). Alternatively, the daemon's startup log and `skoop status` show a setup code that the
first visitor enters at `/claim` to do the same from a browser.

There are three roles:

- **viewer**: browse and play.
- **manager**: also add and remove downloads, follows and titles.
- **owner**: also manage users and settings.

Each role is a bundle of scopes (`library:read`, `downloads:write`, `users:write`, …). Every route
names the scope it needs, and a token never carries more than its user's role allows. The web app
is a public PKCE client, and `skoop` on the same machine is a confidential client whose secret
lives in the data dir. `/health`, client hook pings and poster images stay unauthenticated.

OpenID Connect discovery needs HTTPS or `localhost`. Behind a reverse proxy, or when the app is
opened on more than one address, list them all:

```toml
[daemon]
origins = ["https://skoop.example.com", "http://192.168.1.7:5700"]
```

The daemon then honours the proxy's `X-Forwarded-Host`/`-Proto` and refuses any other host, which
also shuts out DNS rebinding. Each origin is its own issuer, so you sign in once per address.

## Playing in the browser, on a TV, over Cast

MP4s the browser can decode play as they are. Anything else (MKVs, E-AC-3, DTS) is served as HLS:
the daemon remuxes on the fly, copying the video and converting audio to AAC only when the
browser can't decode it. The stream is cut into segments on the file's keyframes, which is why
every file gets a keyframe index (`[enrich.keyframes]`). If the index is missing, the player builds
it on first play, and the title shows as *indexing* on its card and in Activity until then.

Every signed-in user has their own positions, watched marks and subtitle preferences. The player
reports progress as it goes, and the title page resumes and offers the next episode.
`[enrich.skips]` gives the player a *Skip intro* button and a *Next episode* countdown in the
credits, but only where the daemon is sure of them. A crowd-sourced guess gets the button without
the countdown.

**The TV app** (`packages/tv`, Android TV / Google TV, Android 8+) has shelves, title pages and a
native player (Media3) that draws subtitles the way the web player does. It adds what you're watching to
the home screen's Watch Next row. The daemon announces itself as `_skoop._tcp` over mDNS (with the
first `daemon.origins` entry as the address when a proxy fronts it), and the app lists what it
hears before offering a field for an address.

To sign the app in, it shows a code. Open **⋯ → Sign in a TV** in the web app and type it, and the
device gets a session as you, with your role (RFC 8628 device authorization). The approve page
names the device. Only approve a code you can see on your own screen: a code someone else sends
you signs *their* device in as you. **Settings → Devices** lists the TVs signed in as you and can
sign one out, which takes hold within `auth.access_minutes`. To install the app, see
[Installing the TV app](#installing-the-tv-app).

**Chromecast**: the daemon is the sender. It finds Cast devices over mDNS on its own network
and hands the TV the same HLS or MP4 URL the page would play. That's why the Cast button works
from any browser and no Google script is loaded. The TV fetches the stream over plain HTTP from the
daemon's own address on the interface that reached it, whatever address the browser is on, so the
video never detours through a reverse proxy. On the TV, skoop's own receiver (`packages/receiver`)
draws subtitles the way the web player does (same presets, size, timing offset, HDR variant,
PGS). The daemon learns which codecs the TV decodes, so E-AC-3 or TrueHD is passed through as it
is instead of being remuxed to AAC. A Google TV running the skoop app takes the cast itself (Cast
Connect). **AirPlay** uses Safari's own picker, since Safari plays HLS natively.

In Docker, both mDNS directions (TV discovery and Cast) need `--network host`.

### Installing the TV app

Each [release](https://github.com/elsmr/skoop/releases) carries `skoop-tv.apk`. There is no Play
Store listing. Install it one of two ways:

- **From the TV.** Install the *Downloader* app (by AFTVnews) from the Play Store, allow it to
  install unknown apps when it asks, and open
  `https://github.com/elsmr/skoop/releases/latest/download/skoop-tv.apk`. Run it again with the
  same address to update.
- **From a computer, over adb**, which also enables Cast Connect: casting to that TV opens the
  skoop app instead of the web receiver. The Cast stack only launches apps Play installed, so
  name Play as the installer:

  ```sh
  adb install -r -i com.android.vending skoop-tv.apk
  ```

  Step 2 below connects adb to the box.

Then open skoop on the TV. It lists the skoop servers it hears on the network, or takes an address,
and shows a code to approve under **⋯ → Sign in a TV** in the web app.

Casting works on any Chromecast or Google TV either way: skoop's receiver is published, so there is
nothing to register.

#### Building it yourself

1. **The toolchain**: JDK 17 and the Android command-line tools. On macOS:

   ```sh
   brew install openjdk@17 android-commandlinetools
   sdkmanager "platforms;android-37.0" "build-tools;36.0.0" platform-tools
   ```

   `run.sh` defaults `JAVA_HOME` and `ANDROID_HOME` to Homebrew's paths; set both elsewhere.

2. **Connect the box over Wi-Fi.** You do this once per box.
   - On the TV: Settings → System → About → press *Android TV OS build* seven times.
   - Then: Settings → System → Developer options → Wireless debugging: on → *Pair device with
     pairing code*.
   - Then, with that dialog still open, run:

   ```sh
   adb=$ANDROID_HOME/platform-tools/adb
   $adb pair <tv-ip>:<pairing port> <six-digit code>   # the port and code the dialog shows
   $adb connect <tv-ip>:<port>                         # the port at the top of the Wireless debugging screen
   ```

   The pairing holds, but the connect port changes on every reboot. `adb devices` should list the
   box.

3. **Build, install and start**: `packages/tv/run.sh`. It builds the release variant, installs it
   with Play named as the installer (Cast Connect only launches apps Play installed), and
   precompiles it, because a sideloaded app would otherwise stutter while you scroll until the
   box's nightly compile. `run.sh --debug` builds the debuggable variant instead. Run it again to
   update.

4. **Sign in.** The app lists the skoop daemons it hears on the network, or takes an address.
   Approve the code it shows under **⋯ → Sign in a TV** in the web app.

`run.sh` signs with the debug key, so its build cannot update a release APK or the reverse:
uninstall the other one first. The release workflow signs with the key in its
`SKOOP_TV_KEYSTORE` secret. The toolchain notes at the top of `packages/tv/run.sh` also set up an
emulator, and [CONTRIBUTING.md](CONTRIBUTING.md) covers pointing the app at a dev stack.

## How it works

```
get ──▶ metadata (IMDb id) ──▶ indexers ──▶ score vs quality profile ──▶ disk gate ──▶ client
                                                                                      │
daemon: client hook (curl) / inotify / reconcile timer ──▶ process ──▶ import ◀── file complete
                                                                 └─▶ hardlink|copy|move → library → player refresh
                                                                 └─▶ enrich: subtitles, timing, keyframes, trickplay, skips
                                                        seed ratio reached ──▶ remove torrent + data
```

Download states: `downloading → imported → done`. `imported` means the file is playable and still
seeding. Every transition is a compare-and-set in SQLite, so hooks, inotify and the reconcile pass
can race safely. A season pack doesn't wait for the whole torrent: each episode is imported and
indexed as soon as its file is complete.

A **follow** is a `download` that keeps running. The daemon re-checks it hourly while something
aired in the last two weeks, and every `follow.check_hours` otherwise. It grabs the first release
the profile accepts, and marks the follow done when the scope is on disk (for open-ended scopes,
also once the series has ended). Series default to new episodes only (`--from 3`, `--all` and
`--season 2` widen that), and `download` offers to follow a series that is still running. A movie
is not searched before its digital or disc release date. When no such date is known, skoop waits
`movie_wait_days` after the first release date. Movie releases must carry a source tag, so
mislabelled low-quality releases are rejected. `follow ls` shows what each follow waits for, and
`status` and `doctor` flag follows that have wanted something for `stale_days` without finding it.
Deleting a season makes the title's follows skip it.

## Configuration

`~/.config/skoop/config.toml` (or `$SKOOP_HOME/config.toml`; in Docker, `config.toml` in `CONFIG_DIR`).
The library, downloads, indexers and trackers are also editable under Settings in the web app. `init` writes a fully
commented one, starting with a `#:schema` line that gives Taplo-based editors (VS Code *Even
Better TOML*, Zed, Helix, Neovim) completion and hover docs from `schema/config.json` — generated
from the same validator the CLI uses (`bun run schema`). Any key:
`SKOOP_<SECTION>__<KEY>=value` in the environment.

Only two things are required: the `[library]` folders and at least one indexer (Cinemeta
and TVmaze answer metadata without keys, the builtin engine downloads without a client). The
daemon is needed for downloads, imports, follows and the web app; everything else is optional. `doctor`
marks what is still missing as *needed before skoop download works*, and the web app's library page
says the same until it is fixed.

```toml
[library]
movies = "/media/Movies"
series = ["/media/Series", "/mnt/external/Series"]   # a list spreads a kind over drives

[handoff]
strategy = "hardlink"      # hardlink (a copy across drives or on FAT/exFAT) | copy | move
seed_ratio = 1

[naming]
preset = "jellyfin"        # or plex; or your own:
# movie   = "{title | clean} ({year})/{title | clean} ({year}).{ext}"
# episode = "{series | clean}/Season {s00}/{series | clean} {s00e00}.{ext}"
# fields: title series year imdb tmdb tvdb season s00 episode e00 s00e00 episodeTitle ext
# filters: clean upper lower title kebab pad2

[quality]
profile = "uhd"                 # builtin: uhd | hd | compact — `skoop quality <name>` shows one
# any profile key here tweaks it globally; [quality.movie] / [quality.episode] per kind:
# resolutions = ["2160p", "1080p", "720p"]   ordered, best first; missing = rejected
# hdr         = ["hdr", "dv+hdr", "sdr", "dv"]
# codecs      = ["x265", "x264", "av1"]
# audio       = ["en"]                       untagged = original language; foreign-only tags penalised
# bitrate     = { "2160p" = { min = 6, max = 60 }, "1080p" = { min = 2, max = 25 } }   Mbps

[quality.profiles.living-room]  # your own, layered on `base`
base = "uhd"
audio = ["en", "nl"]

[titles.tt0000002]              # per title: skoop quality pin "quiet signal" hd
quality = "hd"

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
# kinds = ["movie", "series"]          # default both
# cat = { movie = "201", series = "205" }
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

# [players.jellyfin]                   # only alongside an existing media server: refreshed after each import
# url = "http://127.0.0.1:8096"        # or [players.plex] with token = "…"
# api_key = "…"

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
                                       # `skoop library enrich <dir> --only keyframes` does the backlog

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

## Running as a service, logs and telemetry

Outside Docker, `skoop daemon install` writes a user-level unit (`~/.config/systemd/user` on Linux,
`~/Library/LaunchAgents` on macOS) pointing at this binary and starts `skoop daemon`.
Nothing outside your home is touched, no root needed; `daemon uninstall` reverses it,
`skoop status` / `daemon logs` show what it is doing (`logs` renders the stored logfmt in
colour on a terminal; in Docker it is `docker logs`). On Linux run
`loginctl enable-linger` once so it survives logout. `init` offers this step.

Logs are logfmt when piped or under a service manager, coloured on a terminal; `FORCE_COLOR=1`
(or `docker run -t`) forces colour, `NO_COLOR=1` forbids it. `daemon.log_level` (`debug`, `info`,
`warn`, `error`; default `info`, or `SKOOP_DAEMON__LOG_LEVEL`) sets how much; `debug` adds every
provider call, search decision, spawned ffmpeg and HTTP request, and `--verbose` does the same for
one run of any command. Every line written while handling a request carries its `trace_id`, and an
API error returns the same id (the `X-Trace-Id` header, `error.trace` in the body): quote it in a
bug report and `grep trace_id=<id>` finds everything that request did.

**OpenTelemetry**: set the standard `OTEL_EXPORTER_OTLP_ENDPOINT` (OTLP over HTTP, e.g.
`http://collector:4318`) and the daemon exports traces, metrics and logs there; `OTEL_*`
variables such as `OTEL_EXPORTER_OTLP_HEADERS` and `OTEL_RESOURCE_ATTRIBUTES` apply as usual.
Unset, nothing leaves the process. Spans cover each request, reconcile pass, hook, search,
enrichment, provider call and ffmpeg run; metrics include request and provider latency, downloads by
state, active streams and cast sessions.

`packaging/skoop.service` remains as a hardened system-level template for a dedicated
`skoop` user sharing your media group; Docker uses `daemon` as the entrypoint.

Client hooks (`skoop daemon hooks`) make imports and seed cleanup instant. Each hook is a one-line
`curl` to the daemon's loopback listener (`daemon.listen`, default `127.0.0.1:5700`), so it
runs as the client's user or inside the client's container without access to your config or
database — set `daemon.hook_url` when the client cannot reach `127.0.0.1`. Without hooks the
daemon still imports via inotify on the download directory and reconciles every
`daemon.reconcile_min` minutes.

## For scripts and agents

- `--json` on every data command, with stable field names.
- `--yes`, `--season`, or an IMDb id in place of a title (`skoop library ls` lists them) remove
  every prompt. Without a TTY, the CLI never waits: an ambiguous request exits **3** with the
  candidates in the output.
- Exit codes: `0` ok · `1` failure · `2` usage · `3` a choice is needed.
- `skoop help --json` describes all commands, options and exit codes.

## Development

You need Bun ≥ 1.4, a Rust toolchain (rustup) and ffmpeg. The e2e suite also wants Chromium
(`bun run --cwd e2e playwright install chromium`).

```sh
bun install
bun run build:rqbit       # the torrent engine's addon; again after editing its Rust
bun run dev:stack         # the whole thing from source, reloading on edit
```

`dev:stack` starts fake providers (catalogue, indexer, poster host), an rqbit session seeding a
two-second test pattern, and a daemon on a throwaway `SKOOP_HOME` with a small fictional library.
The UI runs with HMR in front of it. Sign in as `dev` / `dev-password` (owner) or `guest` /
`guest-password` (viewer). The banner prints the URLs, the log and a CLI line wired to the stack.
Nothing reaches the internet, and Ctrl-C deletes everything.

| Command | What it does |
| --- | --- |
| `bun run dev:stack --otel` | the same, exporting traces, metrics and logs to a local ClickStack (HyperDX on :8080) |
| `bun run dev:stack --lan` | the daemon on every interface, for a TV on the network |
| `bun run dev:docker` | the stack on the image's Debian + ffmpeg |
| `bun run dev <command>` | the CLI alone, state in `packages/cli/.dev` |
| `bun run dev:web` | the UI alone with HMR, proxied to `SKOOP_DAEMON` (default :5700) |
| `bun run check` | oxlint, oxfmt, tsc for every package, unit tests |
| `bun run e2e` | builds the binary, then drives it (CLI, daemon, web app in Chromium) against the fakes |
| `bun run bench` | parsers and ffmpeg passes on synthetic fixtures |
| `bun run schema` | regenerates `schema/config.json`, `schema/wire.json` and the TV app's `Wire.kt` |
| `cd packages/tv && ./gradlew ktfmtCheck lintDebug` | the TV app's checks |

Each worktree gets its own ports (web 5173, daemon 5701, +10 per worktree), so several stacks run
side by side.

The workspace:

| Package | |
| --- | --- |
| `std` | results, `parseJson`, backoff: what everything builds on |
| `contract` | every shape that crosses a boundary (HTTP API, SSE, Cast, provider ports), as valibot schemas |
| `core` | the library: release parsing and matching, planning, adapters, SQLite, the pipeline |
| `api` | everything the daemon serves over HTTP |
| `cli` | the binary, and the only thing that talks to a terminal |
| `web` | the React web app, embedded in the binary |
| `rqbit` | the builtin torrent engine, a native addon over rqbit |
| `cast`, `receiver` | the Cast sender in the daemon, and the receiver page on the TV |
| `subtitles` | subtitle parsing and rendering shared by the web app and the receiver |
| `tv` | the Android TV app (Kotlin, Compose) |

[CONTRIBUTING.md](CONTRIBUTING.md) has the architecture and its layer rules, testing, logs and
traces, the commit format, and releases. [AGENTS.md](AGENTS.md) is the short version for coding
agents.

## Status

v0.1. Tested end to end with Transmission + Jellyfin on Linux. qBittorrent, Plex, TMDB, OMDb and
Torznab adapters are written against their documented APIs and need real-world confirmation.

Windows (x64) is experimental: it builds and its unit tests run in CI, but nobody has run it on a
real Windows machine yet. Running the daemon as a service and client hooks are Linux and macOS
only; on Windows, run `skoop daemon` yourself.

Roadmap: re-picking a release when a download stalls, notifications (webhook / Apprise), and
quality upgrades.

## Legal

skoop ships no indexers and no content. It is for media you have the right to download and store;
what you point it at is your responsibility. This product uses the TMDB API but is not endorsed or
certified by TMDB.

MIT.
