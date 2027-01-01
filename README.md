<p align="center"><img src="docs/banner.svg" width="720" alt="Skoop"></p>

<p align="center">A self-hosted media center with downloads built in.</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#cli-reference">CLI</a> ·
  <a href="#configuration-reference">Configuration</a> ·
  <a href="#development">Development</a>
</p>

Pick a title and Skoop finds a release on your indexers, downloads it, files it and plays it in the
browser, on Android TV or over Chromecast. One binary replaces the torrent client, media server and
\*arr stack, and still works alongside them if you already run them.

## Features

- **Add a title, not a torrent.** A quality profile picks the release, or you pick it yourself.
- **Auto-download** new episodes as they air, and movies once a digital or disc release is out.
- **Built-in torrent engine** (rqbit), or Transmission and qBittorrent.
- **Bring your own indexers**: any site with a JSON or RSS search API, added directly, or
  Torznab/Newznab. Jackett and Prowlarr work but aren't needed. None are bundled.
- **Plays anything in the browser**: MKV, E-AC-3 and DTS are remuxed to HLS on the fly.
- **Play now**: start a title and watch it while it downloads, in the browser or on the TV.
- **Android TV app and Chromecast**, with E-AC-3/TrueHD passthrough. AirPlay works through Safari.
- **Skip intro, next episode, an episode list, seek previews and synced subtitles**, added after import.
- **Accounts** with their own watch state and three roles: viewer, manager and owner.
- **Plain folders** that Jellyfin and Plex can read too. Files are hardlinked, so they keep seeding,
  and a library can span several drives.
- **One binary** with SQLite and a TOML config, running as a Docker image or a user service.
- **Scriptable CLI** with `--json` everywhere and stable exit codes.

## Requirements

- Linux on the same network as your TVs, or the desktop app on Windows or macOS.
- Disk space for the library and downloads, on one filesystem so imports are hardlinked.
- At least one indexer. Skoop ships none.
- To watch: any browser, Android TV / Google TV (Android 8+), or any Chromecast.

The following are optional:

- API keys for TMDB, OMDb or MDBList (metadata and scores).
- API keys for SubDL or OpenSubtitles (subtitles).
- A forwarded peer port.
- A GPU for previews.
- A reverse proxy for access from outside the house.

## Install

### Docker Compose

The image includes ffmpeg. TV discovery and Cast use mDNS, which needs host networking, so use Docker
on Linux and the binary on a Mac.

```sh
git clone https://github.com/elsmr/skoop && cd skoop
cp .env.example .env             # set CONFIG_DIR and MEDIA_DIR; the rest is optional
mkdir -p /srv/skoop /srv/media/Movies /srv/media/Series
docker compose up -d             # or --profile jackett up -d, to run Jackett beside it
```

Compose pulls the published image, or builds it from the checkout (several minutes) when it
cannot. Downloads go to `downloads/` under `MEDIA_DIR`, beside the library. Every
`SKOOP_<SECTION>__<KEY>` line in `.env` sets that config key, and `.env.example` lists the useful
ones. For a GPU, uncomment the Intel/AMD or NVIDIA block in `compose.yml`. The container runs as
root unless `.env` sets `PUID` and `PGID`, and that user must be able to write both folders.

**Image variants.** The default image carries VAAPI drivers for both Intel and AMD. Set
`IMAGE_VARIANT` in `.env` for a smaller one:

| `IMAGE_VARIANT` | Tag                   | GPU decoding       | Platforms    |
| --------------- | --------------------- | ------------------ | ------------ |
| (unset)         | `latest`, `<version>` | Intel, AMD, NVIDIA | amd64, arm64 |
| `intel`         | `latest-intel`        | Intel, NVIDIA      | amd64        |
| `amd`           | `latest-amd`          | AMD, NVIDIA        | amd64        |
| `slim`          | `latest-slim`         | NVIDIA             | amd64, arm64 |

NVIDIA works with every variant: its libraries come from the host through the container toolkit.
Without a working GPU, Skoop decodes in software and `skoop doctor` says what is missing.

To update: `docker compose pull && docker compose up -d`.

### From source

You need Bun (the version in `package.json`'s `packageManager`) and a Rust toolchain. ffmpeg is needed for anything but browser-ready MP4s, and
for previews, embedded subtitles and skip detection.

```sh
bun install
bun run build:rqbit      # the torrent engine's native addon
bun run build            # → packages/cli/dist/skoop, one binary with the web app inside
install -m 755 packages/cli/dist/skoop ~/.local/bin/
skoop init               # library folders, an indexer, the owner account, the daemon as a user service
```

### Release binaries

```sh
curl -fsSL https://raw.githubusercontent.com/elsmr/skoop/main/packaging/install.sh | sh
```

This installs the newest server release's tarball into `~/.local/bin`. Server releases
(`server-v<version>`) carry Linux tarballs for `x64` and `arm64`, an experimental
`skoop-windows-x64.zip` and a multi-arch image on ghcr.io (`packaging/release.sh`).
On macOS, the desktop app brings the server.

### Is it really Skoop?

The Windows and macOS builds are signed with Skoop's own certificate, not one bought from Microsoft's
or Apple's partners, so both still warn when you first open a download. On Windows choose **More info**,
then **Run anyway**; on macOS close the warning, then choose **Open Anyway** under System Settings ›
Privacy & Security. To check that a file comes from here, compare its certificate's SHA-256
fingerprint:

```
34:E3:A0:D7:F4:E1:C6:32:88:12:6E:C2:08:62:C1:42:4B:2D:50:E5:E4:89:52:57:3D:66:91:62:51:18:6A:2C
```

```sh
# macOS
codesign -d --extract-certificates=/tmp/skoop- /Applications/Skoop.app
openssl x509 -inform der -in /tmp/skoop-0 -noout -fingerprint -sha256
# Windows, in PowerShell: the same without the colons
(Get-AuthenticodeSignature .\Skoop_*-setup.exe).SignerCertificate.GetCertHashString("SHA256")
```

## Getting started

Open `http://<host>:5700/`:

1. **Claim the install.** Run `skoop claim` (in Docker: `docker exec -it skoop skoop claim`), or
   enter the setup code from the daemon log at `/claim`.
2. **[Add an indexer](#add-an-indexer)** under Settings › Indexers. The library page lists whatever
   still blocks downloads.
3. **Add a title** with `a`. ⌘K searches everything, and `?` lists every shortcut.

The same works from a terminal:

```sh
skoop download "quiet signal"    # prompts for seasons (or --season 1,2 / --yes for all)
skoop follow "quiet signal"      # new episodes as they air
skoop status -w                  # what the daemon is doing, live
```

### Add an indexer

Skoop ships no indexers, and doesn't need Jackett or Prowlarr to reach one. Paste addresses under
Settings › Indexers, one per line:

- **JSON / RSS site**: the address of a search on the site's API or feed, such as
  `https://json.example/search?q=test`. Skoop swaps the search word. If it
  can't tell which word that is, paste a search for `1080p`.
- **Torznab**: the Torznab or Newznab URL with its API key, `https://torznab.example/api?apikey=…`,
  from the site or from Jackett or Prowlarr.

Skoop asks each one once, works out the format and which fields hold what, and adds those that
work; a line from **Copy all** says it all itself, and is added even while the site is down. Where it gets a field wrong, say so after a `#`: `…/search?q=test#hash=info_hash&kinds=series`,
with the names below (`cat.movie`, `cat.series` and `tracker`, once per tracker, for the nested
ones), or use **Advanced** in the form. **Copy all** gives the list back in the same form, API keys
included, to paste into another Skoop.

The same can be written in `config.toml`. A JSON site that answers
`{"results": [{"name": "…", "info_hash": "…", "size": 4200000000, "seeders": 12}]}`:

```toml
[indexers.custom.example-json]
url = "https://json.example/search?q={query}&cat={cat}"
format = "json"
cat = { movie = "movies", series = "tv" } # the site's own category ids
items = "results"
title = "name"
hash = "info_hash" # or magnet, or link for a .torrent URL
size = "size"
seeders = "seeders"
```

An RSS feed with the usual `<title>` and `<enclosure>` (or a magnet `<link>`) needs only the
elements that differ:

```toml
[indexers.custom.example-rss]
url = "https://rss.example/search?q={query}"
format = "rss"
seeders = "seeders" # <seeders>12</seeders>
```

Every key is in the
[configuration reference](#configuration-reference).

### Installing the TV app

Each [TV release](https://github.com/elsmr/skoop/releases?q=tv-v&expanded=true) (`tv-v<version>`)
carries `skoop-tv.apk`. There is no Play Store listing.

**From a computer over adb** `adb install -r -i com.android.vending skoop-tv.apk`.
Step 2 of [Building it yourself](#building-the-tv-app-yourself) connects adb to the box.

Open Skoop on the TV. It lists the servers it hears on the network, or takes an address, and shows
a code. Approve it under **Settings → Devices** in the web app. Casting works on any Chromecast or
Google TV without the app.

## How it works

```
get ──▶ metadata (IMDb id) ──▶ indexers ──▶ score vs quality profile ──▶ disk gate ──▶ client
                                                                                      │
daemon: client hook (curl) / inotify / reconcile timer ──▶ process ──▶ import ◀── file complete
                                                                 └─▶ hardlink|copy|move → library → player refresh
                                                                 └─▶ enrich: subtitles, timing, keyframes, trickplay, skips
                                                        seed ratio reached ──▶ remove torrent + data
```

### Downloads and imports

Download states: `downloading → imported → done`. `imported` means the file is playable and still
seeding. Every transition is a compare-and-set in SQLite, so hooks, inotify and the reconcile pass
can race safely. A season pack doesn't wait for the whole torrent: each episode is imported and
indexed as soon as its file is complete.

Files are hardlinked into the library, and the torrent is removed at the seed ratio. The built-in
engine downloads a title bound for another drive into that drive's hidden `.skoop-downloads` folder,
so it is hardlinked there too (`clients.builtin.per_drive`). exFAT and FAT have no hardlinks: there
the file is renamed into the library and shared from there. An external client's download is copied
across drives and on FAT/exFAT.

A download is refused when it would leave less than `disk.min_free_gb` free. When a kind lists
several folders, a title is read from all of them, and a download goes where there is room,
preferring the drive that already holds the title, then the folder chosen in Settings › Library
(`disk.save_movies_to`, `disk.save_series_to`), then one it can hardlink to. While a drive is
unplugged, its downloads wait and go on when it is back, and its titles are not fetched again.

Indexers that return bare info hashes instead of magnets get the announce URLs under Settings ›
Trackers, which starts with a few public ones; with that list emptied those downloads find peers
through DHT alone.

### Follows

A **follow** is a `download` that keeps running. The daemon re-checks it hourly while something
aired in the last two weeks, and every `follow.check_hours` otherwise. It grabs the first release
the profile accepts, and marks the follow done when the scope is on disk (for open-ended scopes,
also once the series has ended). Series default to new episodes only (`--from 3`, `--all` and
`--season 2` widen that), and `download` offers to follow a series that is still running. A movie
is not searched before its digital or disc release date. When no such date is known, Skoop waits
`movie_wait_days` after the first release date. Movie releases must carry a source tag, so
mislabelled low-quality releases are rejected. `follow ls` shows what each follow waits for, and
`status` and `doctor` flag follows that have wanted something for `stale_days` without finding it.
Deleting a season makes the title's follows skip it.

### Playback

MP4s the browser can decode play as they are. Anything else (MKVs, E-AC-3, DTS) is served as HLS:
the daemon remuxes on the fly, copying the video and converting audio to AAC only when the
browser can't decode it. The stream is cut into segments on the file's keyframes, which is why
every file gets a keyframe index (`[enrich.keyframes]`). If the index is missing, the player builds
it on first play, and the title shows as _indexing_ until then.

**Play now** (in Add, on the title page and beside each release in the picker) starts a download
and opens the player at once. A title still downloading also offers Play, in the browser and on
the TV. Either way it plays from the start once its first seconds are on disk, after waiting up to
ten seconds for subtitles; the timeline grows with the download, and a seek stops at what has
arrived. This works for Matroska and MP4 files, whose own index (Cues, or the MP4's moov) is read
first wherever in the file it sits; other containers play once imported. While the download is
slower than the video, the daemon asks the trackers and the DHT for more peers, at most every five
minutes. A download's details list its peers and have _Find more peers_ and _Add peer_ for doing
it by hand.

Play now always downloads through Skoop's own engine, even when qBittorrent or Transmission is set
up, because neither hands over a file before it completes. The engine connects from the daemon's
machine, not through your client and whatever VPN it sits behind. So playing while downloading is
on by default only when no external client is set; with one, Play now stays hidden until the owner
turns on **Settings → Playback → Play while downloading**. `[playback] stream_while_downloading`
in config.toml decides it either way and locks the switch. `[clients.builtin] trackers` adds
announce URLs to every public torrent the engine downloads, never to a private one.

The player reports progress per user, and the title page resumes and offers the next episode.
`[enrich.skips]` gives the player a _Skip intro_ button and a _Next episode_ countdown in the
credits, but only where the daemon is sure of them. A crowd-sourced guess gets the button without
the countdown. Outside the credits, _Next episode_ sits beside Play whenever there is one. Press `?`
in the web player for every key.

**TV app** (`packages/tv`): shelves, title pages, search that also finds titles to add, a native
player (Media3) that draws subtitles the way the web player does, and the home screen's Watch Next
row. In the player ← and → move the picture itself, faster while held: OK plays from there, Back
returns to where you were. The season's episodes, audio and subtitles, with their size, height and
look, are panels over the film. The daemon announces itself as
`_skoop._tcp` over mDNS, with the first `daemon.origins` entry as the address when a proxy fronts
it. Sign-in is RFC 8628 device authorization: the device gets a session as you, with your role.
Only approve a code you can see on your own screen, because a code someone else sends you signs
_their_ device in as you. **Settings → Devices** lists your TVs and signs one out.

**Chromecast**: the daemon is the sender. It finds Cast devices over mDNS and hands the TV the same
HLS or MP4 URL the page would play, so the Cast button works from any browser and no Google script
is loaded. The TV fetches the stream from the daemon's own address on the interface that reached
it, so video never detours through a reverse proxy. Skoop's receiver (`packages/receiver`) draws
subtitles the way the web player does, and the daemon learns which codecs the TV decodes, so E-AC-3
or TrueHD is passed through instead of remuxed. A Google TV running the Skoop app takes the cast
itself (Cast Connect). **AirPlay** uses Safari's own picker, since Safari plays HLS natively.

### Accounts

The daemon is its own OAuth 2.1 / OpenID Connect server. A fresh install has no owner:
`skoop claim` creates the **owner** from the terminal, or the first visitor enters the setup code
from the startup log or `skoop status` at `/claim`.

| Role    | Can                                               |
| ------- | ------------------------------------------------- |
| viewer  | browse and play                                   |
| manager | also add and remove downloads, follows and titles |
| owner   | also manage users and settings                    |

Each role is a bundle of scopes (`library:read`, `downloads:write`, `users:write`, …). Every route
names the scope it needs, and a token never carries more than its user's role allows. The web app
is a public PKCE client, and `skoop` on the same machine is a confidential client whose secret
lives in the data dir. `/health`, client hook pings and poster images stay unauthenticated.

OpenID Connect discovery needs HTTPS or `localhost`. Behind a reverse proxy, or when the app is
opened on more than one address, list them all in `daemon.origins`. The daemon then honours the
proxy's `X-Forwarded-Host`/`-Proto` and refuses any other host, which also shuts out DNS rebinding.
Each origin is its own issuer, so you sign in once per address.

**Locked out?** An owner who lost their password, or whose provider is down, gets a new one from a
terminal on the machine Skoop runs on:

```sh
skoop claim elias                         # `skoop claim` alone says who the owners are
docker exec -it skoop skoop claim elias   # in Docker
docker compose run --rm skoop claim elias # in Docker, while the container is stopped
```

It asks for the password twice and signs that owner out everywhere. It works whether the daemon runs or
not, also for an owner who never had a password or was turned off: it turns them on again. Anyone else gets a new password from an owner, under
Settings → Users. An account at your provider still signs them in too. If it isn't theirs, unlink it
under Settings → General, then remove TVs and apps they don't know under Settings → Devices: those stay.

The desktop app's own server keeps its data apart, so there the command needs the app's `skoop` and folders:

```sh
# macOS
cd ~/Library/Application\ Support/dev.skoop.desktop
SKOOP_CONFIG_DIR="$PWD" SKOOP_DATA_DIR="$PWD" /Applications/Skoop.app/Contents/MacOS/skoop claim elias
```

```powershell
# Windows, in PowerShell
$env:SKOOP_CONFIG_DIR = "$env:APPDATA\dev.skoop.desktop"
$env:SKOOP_DATA_DIR = "$env:LOCALAPPDATA\dev.skoop.desktop"
& "$env:LOCALAPPDATA\Skoop\skoop.exe" claim elias
```

`skoop claim` works for whoever is an owner at that moment, and says who they are. If groups at your provider
made you a viewer or turned you off, put `owner_groups` right before the next start, or they do it again.

Locked out by an address set under Settings → Network instead? On the machine itself, open
`http://127.0.0.1:5700` (your port, or the address in `daemon.listen`): Skoop's own IP addresses are let in
whatever `daemon.origins` says. In Docker that holds when the port outside is the one inside. What always
works is starting Skoop with `SKOOP_DAEMON__ORIGINS='["http://192.168.1.7:5700"]'` or
`SKOOP_DAEMON__LISTEN=127.0.0.1:5700`: a variable wins over what was saved in the app.

#### Sign in with your own provider

People can also sign in at an OpenID Connect provider, such as Authentik, Keycloak or Pocket ID.
Passwords keep working beside it. With SCIM the provider can also make and turn off people here by itself: see
"People from your provider" below.

```toml
[daemon]
origins = ["https://skoop.example.com"] # every address people open Skoop on

[auth.oidc]
name = "Pocket ID" # the button says "Sign in with Pocket ID"
issuer = "https://id.example.com" # exactly as the provider writes it, final slash included
client_id = "…"
client_secret = "…"
# scopes = ["openid", "profile"]          # the default
```

In Docker, the same in `.env`. Keep the single quotes; an empty one counts as not set:

```sh
SKOOP_DAEMON__ORIGINS='["https://skoop.example.com"]'
SKOOP_AUTH__OIDC__NAME='Pocket ID'
SKOOP_AUTH__OIDC__ISSUER='https://id.example.com'
SKOOP_AUTH__OIDC__CLIENT_ID='…'
SKOOP_AUTH__OIDC__CLIENT_SECRET='…'
```

Restart the daemon after a change. The exact issuer is the `issuer` line in the provider's
`<issuer>/.well-known/openid-configuration`.

At the provider, make a client with a secret (a "confidential" one) for the authorization code flow. Its
redirect address is `https://skoop.example.com/oauth/oidc/callback`: add one for each address people
sign in on. If it asks for a back-channel logout address, see "Signing out at the provider" below.

- **It needs https**, for the provider and for Skoop; only `localhost` may do without. On any other plain
  http address the button is not there. `allow_http = true` lifts this, but then anyone on that network can
  take over a sign-in.
- **Someone new becomes a viewer.** The owner changes that in Settings → Users, or groups decide it (below).
  A sign-in is never joined to an existing user of the same name: it makes a second one, with a number
  after the name.
- **If you already have a Skoop account**, link it under Settings → General before you first sign in with the
  provider, or you get a second one. Linking asks for your password and then has you sign in at the provider;
  your password keeps working. It never gives you a higher role: if your groups there would, an owner raises
  your role first. If a second account is there already, an owner removes it first. Unlinking is
  in the same place, and needs a password to be left as your way in.
- **The first owner** is made with the setup code, or by `owner_groups` (below).
- **Skoop asks the provider only at sign-in.** Unless the provider reports a sign-out (below), someone you
  remove there stays signed in here until you turn them off in Settings → Users: that signs them out
  everywhere and lets them in no more, with a password or at the provider, and keeps what they watched.
  Without groups, someone you remove in Skoop instead can come back as a new viewer, for as long as they have
  an account at the provider.

**Roles from groups.** Add any of these to `[auth.oidc]` and the provider's groups decide who gets in,
and as what:

```toml
owner_groups = ["skoop-admins"] # full control of Skoop: users, settings, everything
manager_groups = ["skoop-managers"]
viewer_groups = ["family"]
# groups_claim = "groups"                 # what the provider calls its list of groups
```

In `.env`: `SKOOP_AUTH__OIDC__OWNER_GROUPS='["skoop-admins"]'`, and so on.

- The highest match counts, and names are compared exactly, case included. Someone in none of the groups
  doesn't get in, so with only `owner_groups` set, nobody but owners does.
- Groups are read at each sign-in and only then. Someone you took out of all of them is turned off at their
  next sign-in: refused, signed out everywhere, and a password doesn't let them in either. What they watched
  stays, and once a group lets them in again, their next sign-in turns them on. To put
  someone out at once, turn them off in Settings → Users: no group undoes that, only an owner does.
- Settings → Users can't change the role of someone the provider's sign-in made, or turn on someone their
  groups turned off. For an account that was here
  first and then linked, groups can lower the role or shut the person out, never raise it: an owner gives a
  higher role in Settings → Users, up to what their groups allowed at their last sign-in. Someone who unlinks
  keeps the role they had.
- The last owner who has a way to sign in always gets in as owner, whatever the groups say; the log warns
  about it. With two owners who both have no password, and no list of groups from the provider yet, both are
  refused: run `skoop claim <owner>`, or take the groups out of the config.
- On an install without an owner, the first of `owner_groups` to sign in becomes the owner, without the
  setup code. The button is then on the claim page too.
- A password, set in Settings → Users or with `skoop claim`, is a second way in for as long as the groups
  let the person in: Skoop only looks at them when someone signs in at the provider.
- If the provider sends no list of groups for someone new, they are refused, and the log says why that can be:
  they are in no group there, or the provider isn't set up to send groups. What to set differs: some need a
  scope for it, others a setting on the client and refuse a scope they don't know (see the notes below). For
  someone a group let in before, no list means they are in no group any more. So if the provider stops
  sending groups altogether, everyone who then signs in is refused, except the last owner.

**Signing out at the provider.** To have that sign you out of Skoop too, give the provider this as its
back-channel logout address (OpenID Connect Back-Channel Logout):

```
https://skoop.example.com/oauth/oidc/backchannel-logout
```

The provider itself must reach it. An internal `http://skoop:5700/oauth/oidc/backchannel-logout` is fine: the
message is signed. What it ends depends on what the provider reports:

- **One session signed out:** the browser that was signed in with it, if the provider says which session it
  was. TVs and connected apps stay, and a film playing in that browser can run on for up to `auth.media_hours`.
- **The whole person signed out:** all of their browsers, TVs and connected apps; a cast already playing can go
  on for up to `auth.media_hours`. Not every provider reports
  this, so to be sure someone is out, turn them off or remove them in Skoop.

**People from your provider (SCIM).** Above, Skoop hears of someone only when they sign in. A provider that can
send SCIM 2.0 also tells Skoop who there is and who has left: it makes people here before they first sign in,
turns them off at once, TVs and casts included (a file already open plays to its end), and can set their role
from its groups. Add to `config.toml`,
next to `[auth.oidc]`, which it needs:

```toml
[auth.scim]
token = "…" # make one with: openssl rand -hex 32
token_expires = "2027-12-31" # the last day it works, in UTC; after it, make a new one
# owner_groups = ["Skoop admins"]         # later, once everyone is sent: see "Roles" and the order below
# manager_groups = ["Skoop managers"]
# viewer_groups = ["Family"]
```

In `.env`: `SKOOP_AUTH__SCIM__TOKEN='…'`, `SKOOP_AUTH__SCIM__TOKEN_EXPIRES='2027-12-31'`, and so on. At the
provider, enter `https://skoop.example.com/scim/v2` as the address and the token as the bearer token.

- **Skoop shows the provider only whom it sent.** Your local accounts, and people who only ever signed in, are
  not listed, so no sync can remove them. The provider sends each person's `externalId`: if that is who signs in
  here already, it takes over that account, with everything in it. Nobody is matched by name or email.
- **Turned off or removed there, they are turned off here**: signed out everywhere and let in no more, also not
  with a password. What they watched stays, and they get it back when the provider sends them again. An owner can
  turn people off too; the provider doesn't undo that. Someone you remove in Skoop instead comes back as someone
  new, at the next sync or as soon as they sign in.
- **Someone who left before you set this up is unknown to the provider**, so it says nothing about them: turn
  them off in Settings → Users.
- **Roles.** Without groups in `[auth.scim]`, nothing changes about roles. With any of the three lists, being in
  such a group decides at once, for everyone the provider sent, and their groups at sign-in no longer count. The
  highest match wins; someone in none of them is turned off. Someone the provider hasn't sent can then sign in
  at the provider only if `[auth.oidc]` has groups too, and by those; without them only the last owner can. A
  password isn't affected by that. Moving someone signs them out if they leave one group before they are in the
  next. For an account you linked yourself, groups lower the role or shut it out, never raise it. The last owner
  stays owner, with a warning in the log. Take the lists out again, and whoever they had turned off stays off
  until an owner turns them on.
- **Set it up in this order**, so that nobody is signed out on the way: people link their own account; add
  `[auth.scim]` without the three lists; let the provider sync, groups too; then add the lists and restart. With
  the lists there from the start, the first sync signs out everyone it takes over, as people are sent before
  their groups.
- **The token has an end**, so that a lost one doesn't work forever. From 30 days before, owners see it on the
  home page and it is in the log and in `skoop doctor`. After it, nobody is turned off until there is a new one.
  Whoever has the token can turn off everyone it sent and, with `owner_groups` set, make owners: keep it like a
  password.
- **It needs https**, as sign-in does; only `localhost` may do without. Behind a reverse proxy, list the https
  address in `daemon.origins`, or Skoop can't tell what came over https; the proxy must offer TLS 1.2 or later,
  and keep its own hop to Skoop on the same machine or a private network. `allow_http = true` lifts this; then
  anyone on the network can take the token. Some providers look people up by `userName` in the address, which a
  proxy may write to its log.
- Not offered: PATCH, bulk changes, sorting. Skoop says so at `/scim/v2/ServiceProviderConfig`.

What to enter at the provider:

- **Pocket ID** (3.5.0, tried on `localhost`): turn on **SCIM provisioning** under Configuration → Features. Then
  Clients → Skoop → SCIM: the address, starting with `https://`, the token, and **Enable provisioning**. Under
  Access you choose who is sent. The groups in `[auth.scim]` are their friendly names, not the names in
  `[auth.oidc]`. A change arrives within 5 minutes, and everything is sent again every hour; press **Sync now**
  to have someone out at once. It deletes in Skoop whoever it doesn't know, which is only ever someone who came
  through SCIM. If the last owner is turned off there, Skoop refuses, and Pocket ID calls the sync failed until
  there is another owner.
- **Authentik** (from reading its source, not tried): make a SCIM provider with the address as its URL and the
  token, and add it to Skoop's application as a backchannel provider. Leave the subject mode of the OpenID
  provider at "Based on the User's hashed ID": with another, everyone gets a second account. By default it deletes
  who loses access, which turns them off here.
- **Keycloak** doesn't send SCIM. Turn people off in Skoop too.

When a sign-in fails, `skoop daemon logs` has the reason, on a line with `login refused`; for a sign-out from
the provider it says `sign-out from the provider refused`, and for SCIM `scim refused`.

Keycloak 26.8.4 and Pocket ID 3.5.0 were tried with Skoop, on `localhost`:

|                             | Keycloak                                                                                                                                                                | Pocket ID                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `issuer`                    | the realm's URL, on the address you open Keycloak on: use one everywhere                                                                                                | the app's URL; a separate internal URL must be https too                     |
| Who gets in                 | everyone in the realm                                                                                                                                                   | nobody at first: under Access on the client, choose all users or some groups |
| To send groups              | Clients → your client → Client scopes → `<client>-dedicated` → Configure a new mapper → Group Membership, with Token Claim Name `groups`                                | `scopes = ["openid", "profile", "groups"]`                                   |
| `scopes`                    | leave as it is: with `groups` in it, every sign-in fails                                                                                                                | as above                                                                     |
| A group is written as       | `/admin`, its full path                                                                                                                                                 | its name, not its friendly name                                              |
| Logout address              | turn "Front channel logout" off, and the field for it appears. Leave "Backchannel logout session required" on, or every sign-out there also signs out that person's TVs | under Advanced on the client                                                 |
| Signing out everywhere      | browsers only, never TVs and apps                                                                                                                                       | browsers, TVs and apps                                                       |
| Someone disabled or deleted | **stays signed in**: turn them off in Skoop too, or remove them                                                                                                         | signed out of everything                                                     |

- **Keycloak:** leave ID token encryption off. Leave "Full group path" on in the mapper: with it off, a
  subgroup anywhere with the same last name counts too. Someone only in `/family/kids` is not in `/family`, so
  list both.
- **Pocket ID:** someone who signs in there with "Don't stay signed in" has no session to report, so only
  signing out everywhere ends that browser here. When the client is for some groups only, losing the last
  of them signs a person out of everything at once.

Authentik has not been tried; this comes from reading its source:

- **Authentik:** set a signing key on the provider, or its tokens are signed in a way Skoop refuses. Leave
  encryption off. Keep the subject mode away from username and email: those can change hands, and with
  them the Skoop account. The issuer ends in a slash by default and follows the address you open
  Authentik on, so use one address everywhere. Groups come with the `profile` scope. It reports each
  session that ends, never a whole person: turn someone off there and their TVs stay signed in until you
  turn them off or remove them in Skoop.

### HTTP API

The web app talks to a JSON API on the same listener: `/api/status`, `/api/library`,
`/api/items/<imdb>`, `/api/downloads`, `/api/follows`, and `/events` (SSE). Every JSON route, its
scope and its shapes are one table of valibot schemas, `packages/contract/src/ops.ts`;
`schema/wire.json` is the same as JSON Schema.

### MCP

`/mcp` is a Model Context Protocol server (streamable HTTP, spec 2025-11-25). Add
`https://<your Skoop>/mcp` to an MCP client and it finds everything else itself: the 401 names the
protected-resource metadata, which names Skoop as the authorization server. The client is identified
by its [client ID metadata document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/),
signs in with PKCE, and you approve it on a consent page that shows its address, where the answer
goes, and the permissions it asked for, each of which you can untick. Its tokens are bound to `/mcp`
(or `/api`, or both when it asks for the origin) and never carry more than your role.

The tools are the API's own operations: search titles, read a title, the library and downloads, find
releases, add, pause, swap and remove downloads, follow and unfollow, delete titles, seasons and
episodes. A client sees the tools your role allows; one whose token lacks a tool's scope is asked to
come back for it. Settings → Devices lists connected apps and revokes them. Behind a reverse proxy
the public address must be in `daemon.origins`, as for the web app.

## CLI reference

Every command has `--help`, and `skoop help --json` dumps the full tree with options and exit codes.
In Docker, prefix commands with `docker exec -it skoop`. Any command takes an IMDb id in place of a
title (`skoop library ls` lists them).

| Command                                           | What it does                                                                                        |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `download <title>`                                | fetch a title once, best release first. `--season`, `--episode`, `--quality`, `--pick`, `--dry-run` |
| `download ls` / `show <id>` / `rm <id>…`          | list downloads, show one in full, abandon some                                                      |
| `follow <title>`                                  | keep wanting a series or movie as it airs or comes out. `--from`, `--all`, `--season`               |
| `follow ls` / `rm` / `pause` / `resume` / `check` | manage follows; `check` searches now                                                                |
| `status`                                          | daemon health, downloads in flight, recent results. `-w` redraws live                               |
| `library ls [query]`                              | what is on disk, with IMDb ids and follows                                                          |
| `library organize`                                | rename and move an existing library into Skoop's layout. `--dry-run` first                          |
| `library enrich [target]`                         | subtitles, seek previews and keyframe indexes now. `--only`, `--force`                              |
| `library import`                                  | users and watch state from Jellyfin, once                                                           |
| `quality [profile]`                               | list profiles or show one                                                                           |
| `quality pin` / `unpin <title>`                   | pin a title to a profile                                                                            |
| `init`                                            | interactive setup, ending with `doctor`                                                             |
| `claim [name]`                                    | create the owner account, or show the setup code; `claim <owner>` sets a new password for an owner  |
| `doctor`                                          | check config, disks and every integration, live                                                     |
| `daemon`                                          | run the background service                                                                          |
| `daemon install` / `uninstall` / `logs`           | the daemon as a user service                                                                        |
| `daemon once`                                     | one reconcile pass, then exit                                                                       |
| `daemon hooks` / `unhook`                         | torrent client hooks for instant imports                                                            |

Global options: `--json`, `--verbose` (`-v`), `--config <file>`.

For scripts and agents: `--yes`, `--season` or an IMDb id remove every prompt. Without a TTY the
CLI never waits, and an ambiguous request exits **3** with the candidates in the output. Exit
codes: `0` ok · `1` failure · `2` usage · `3` a choice is needed.

## Configuration reference

`config.toml` in the config dir: `~/.config/skoop` on Linux (`$XDG_CONFIG_HOME`),
`~/Library/Application Support/skoop` on macOS, `%APPDATA%\skoop` on Windows, or `CONFIG_DIR` in
Docker. The database and keys live in the data dir: `~/.local/share/skoop` on Linux
(`$XDG_DATA_HOME`), the same Application Support folder on macOS, `%LOCALAPPDATA%\skoop` on Windows.
A macOS or Windows install that already has `~/.config/skoop` or `~/.local/share/skoop` keeps using
it. `SKOOP_CONFIG_DIR` and `SKOOP_DATA_DIR` set either dir, `SKOOP_HOME` both. Any key can also be set as `SKOOP_<SECTION>__<KEY>=value`. The library, downloads, indexers
and trackers are editable under Settings in the web app too, and every other key over
`/api/settings`. A variable wins over the file, and the file over what was saved in the app. The
defaults `init` writes do not count as set, so to pin one of those use a variable.

`init` writes a fully commented file starting with a `#:schema` line, which gives Taplo-based
editors (VS Code _Even Better TOML_, Zed, Helix, Neovim) completion and hover docs from
`schema/config.json`.

Only `[library]` and one indexer are required: Cinemeta and TVmaze answer metadata without keys, and
the built-in engine downloads without a client. `doctor` and the web app's library page say what is
still missing.

```toml
[library]
movies = "/media/Movies"
series = ["/media/Series", "/mnt/external/Series"]   # a list spreads a kind over drives; "/mnt/series/*" is
                                                     # every folder right inside it, looked up at the start

[handoff]
strategy = "hardlink"      # hardlink | copy | move
seed_ratio = 1

[naming]
preset = "jellyfin"        # or plex; or your own:
# movie   = "{title | clean} ({year})/{title | clean} ({year}).{ext}"
# episode = "{series | clean}/Season {s00}/{series | clean} {s00e00}.{ext}"
# fields: title series year imdb tmdb tvdb season s00 episode e00 s00e00 episodeTitle ext
# filters: clean upper lower title kebab pad2

[quality]
profile = "compact"             # built in: compact | uhd | uhd-sdr | uhd-compact | hd | 720p
                                # `skoop quality <name>` shows one; the web app edits them too
# any profile key here counts over every profile; [quality.movie] / [quality.episode] per kind:
# resolutions = ["2160p", "1080p", "720p"]   ordered, best first; missing = rejected
# hdr         = ["hdr", "dv+hdr", "sdr", "dv"]
# codecs      = ["x265", "x264", "av1"]
# audio       = ["en"]                       untagged = original language; foreign-only tags penalised
# bitrate     = { "2160p" = { min = 6, max = 60 }, "1080p" = { min = 2, max = 25 } }   Mbps

[quality.profiles.living-room]  # your own, layered on `base` (uhd when left out); one named "hd" takes the place of the built-in hd
base = "uhd"
audio = ["en", "nl"]

[titles.tt0000002]              # per title: skoop quality pin "quiet signal" hd
quality = "hd"

[disk]
min_free_gb = 20
# save_movies_to = "/mnt/usb/Movies"   # one of library.movies, for new movies; save_series_to likewise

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
# trackers = ["udp://…/announce"]      # added to magnets built from a bare hash; the web app's list when omitted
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
# trackers = ["udp://tracker.example:1337/announce"]   # added to every public torrent, never to a private one
# per_drive = false                      # download everything to download_dir, copying imports to other drives

# [playback]
# stream_while_downloading = true      # Play now, and Play on a title still downloading (always through the built-in
                                       # engine). Unset: on without an external client, off with one; Settings → Playback

# [players.jellyfin]                   # only alongside an existing media server: refreshed after each import
# url = "http://127.0.0.1:8096"        # or [players.plex] with token = "…"
# api_key = "…"

[daemon]
# origins = ["https://skoop.example.com", "http://192.168.1.7:5700"]   # every address the app is opened on
# log_level = "info"                   # debug | info | warn | error

[follow]
# movie_wait_days = 60                 # days after the first release date before a followed movie is searched (no digital date known)
# check_hours = 6                      # between checks; hourly while something is fresh
# stale_days = 60

[enrich.subtitles]                     # after import, fetch subtitles the release lacks
languages = ["en"]                     # default; each user's own languages (web app) are fetched too; sidecar files and embedded tracks (ffprobe) count as present
# sdh = false                          # also fetch hearing-impaired (SDH) subtitles; each user can pick their own in the web app
[enrich.subtitles.subdl]  api_key = "…"          # free key at subdl.com
# [enrich.subtitles.opensubtitles]  api_key = "…"   # 5 downloads/day free

[enrich.trickplay]                     # seek-preview sheets for the web player; one keyframe-only ffmpeg pass per file
enabled = true                         # off by default; ~1 MB and a minute or two of one core per 4K feature
# interval = 15                        # seconds between thumbnails
# width = 240                          # thumbnail width; sheets are 10×10 (tile = 10), JPEG qscale 6 (quality)

[enrich.keyframes]                     # keyframe index the web player streams MKVs from (HLS); read from the file's own
# enabled = true                       # cues or MP4 sample tables, else one ffprobe pass. On by default; the player asks
                                       # for it on demand and `skoop library enrich <dir> --only keyframes` does the backlog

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
# mode = "auto"                        # tries cuda, vaapi, qsv (Linux), videotoolbox (macOS) or d3d11va, qsv, cuda
                                       # (Windows), keeps the first that opens; off | cuda | vaapi | qsv | videotoolbox |
                                       # d3d11va to force one. Anything that fails runs in software and `doctor` says why
                                       # (on Linux, what to install, mount or chmod)
# device = "/dev/dri/renderD128"       # with an explicit mode: render node (vaapi, qsv on Linux) or adapter index (cuda,
                                       # d3d11va, qsv on Windows)
```

## Running as a service, logs and telemetry

Outside Docker, `skoop daemon install` writes a user-level systemd unit (`~/.config/systemd/user`)
pointing at this binary and starts `skoop daemon`. Nothing
outside your home is touched and no root is needed. `daemon uninstall` reverses it. Run
`loginctl enable-linger` once so it survives logout. `init` offers this step.
`packaging/skoop.service` is a hardened system-level template for a dedicated `skoop` user sharing
your media group.

Client hooks (`skoop daemon hooks`) make imports and seed cleanup instant. Each hook is a one-line
`curl` to the daemon's loopback listener (`daemon.listen`, default `127.0.0.1:5700`), so it runs as
the client's user or inside the client's container without access to your config or database. Set
`daemon.hook_url` when the client cannot reach `127.0.0.1`. Without hooks the daemon still imports
via inotify on the download directory and reconciles every `daemon.reconcile_min` minutes.

**Logs** are logfmt when piped or under a service manager, and coloured on a terminal
(`FORCE_COLOR=1` or `NO_COLOR=1` to override). `skoop daemon logs` follows them; in Docker it is
`docker logs`. `daemon.log_level` sets how much, and `debug` adds every provider call, search
decision, spawned ffmpeg and HTTP request; `--verbose` does the same for one run of any command.
Every line written while handling a request carries its `trace_id`, and an API error returns the
same id (`X-Trace-Id` header, `error.trace` in the body), so `grep trace_id=<id>` finds everything
that request did.

**OpenTelemetry**: set `OTEL_EXPORTER_OTLP_ENDPOINT` (OTLP over HTTP, e.g.
`http://collector:4318`) and the daemon exports traces, metrics and logs there; other `OTEL_*`
variables apply as usual. Unset, nothing leaves the process. Spans cover each request, reconcile
pass, hook, search, enrichment, provider call and ffmpeg run; metrics include request and provider
latency, downloads by state, active streams and cast sessions.

## Development

You need Bun (the version in `package.json`'s `packageManager`), a Rust toolchain (rustup) and ffmpeg. The e2e suite also wants Chromium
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

| Command                                            | What it does                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `bun run dev:stack --otel`                         | the same, exporting traces, metrics and logs to a local ClickStack (HyperDX on :8080)  |
| `bun run dev:stack --lan`                          | the daemon on every interface, for a TV on the network                                 |
| `bun run dev:docker`                               | the stack on the image's Debian + ffmpeg                                               |
| `bun run dev <command>`                            | the CLI alone, state in `packages/cli/.dev`                                            |
| `bun run dev:web`                                  | the UI alone with HMR, proxied to `SKOOP_DAEMON` (default :5700)                       |
| `bun run check`                                    | oxlint, oxfmt, tsc for every package, unit tests                                       |
| `bun run e2e`                                      | builds the binary, then drives it (CLI, daemon, web app in Chromium) against the fakes |
| `bun run bench`                                    | parsers and ffmpeg passes on synthetic fixtures                                        |
| `bun run schema`                                   | regenerates `schema/config.json`, `schema/wire.json` and the TV app's `Wire.kt`        |
| `cd packages/tv && ./gradlew ktfmtCheck lintDebug` | the TV app's checks                                                                    |
| `cd packages/tv && ./gradlew :app:checkPlayer`     | the TV player's skip, progress bar and download arithmetic                             |

Each worktree gets its own ports (web 5173, daemon 5701, +10 per worktree), so several stacks run
side by side.

| Package            |                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `std`              | results, `parseJson`, backoff: what everything builds on                                      |
| `contract`         | every shape that crosses a boundary (HTTP API, SSE, Cast, provider ports), as valibot schemas |
| `core`             | the library: release parsing and matching, planning, adapters, SQLite, the pipeline           |
| `api`              | everything the daemon serves over HTTP                                                        |
| `cli`              | the binary, and the only thing that talks to a terminal                                       |
| `web`              | the React web app, embedded in the binary                                                     |
| `rqbit`            | the builtin torrent engine, a native addon over rqbit                                         |
| `cast`, `receiver` | the Cast sender in the daemon, and the receiver page on the TV                                |
| `subtitles`        | subtitle parsing and rendering shared by the web app and the receiver                         |
| `tv`               | the Android TV app (Kotlin, Compose)                                                          |

[CONTRIBUTING.md](CONTRIBUTING.md) has the architecture and its layer rules, testing, logs and
traces, the commit format, and releases. [AGENTS.md](AGENTS.md) is the short version for coding
agents.

### Building the TV app yourself

1. **The toolchain**: JDK 17 and the Android command-line tools. On macOS:

   ```sh
   brew install openjdk@17 android-commandlinetools
   sdkmanager "platforms;android-37.2" "build-tools;36.0.0" platform-tools
   ```

   `run.sh` defaults `JAVA_HOME` and `ANDROID_HOME` to Homebrew's paths; set both elsewhere.

2. **Connect the box over Wi-Fi**, once per box. On the TV: Settings → System → About → press
   _Android TV OS build_ seven times, then Developer options → Wireless debugging: on → _Pair
   device with pairing code_. With that dialog open:

   ```sh
   adb=$ANDROID_HOME/platform-tools/adb
   $adb pair <tv-ip>:<pairing port> <six-digit code>   # the port and code the dialog shows
   $adb connect <tv-ip>:<port>                         # the port at the top of the Wireless debugging screen
   ```

   The pairing holds, but the connect port changes on every reboot.

3. **Build, install and start**: `packages/tv/run.sh`. It installs the release variant with Play
   named as the installer (for Cast Connect) and precompiles it, so a sideloaded app doesn't
   stutter until the box's nightly compile. `run.sh --debug` builds the debuggable variant.

`run.sh` signs with the debug key, so its build cannot update a release APK or the reverse:
uninstall the other one first. The release workflow signs with the key in its
`SKOOP_TV_KEYSTORE` secret. The notes at the top of `packages/tv/run.sh` also set up an emulator.

## Status

v0.1. Tested end to end with Transmission + Jellyfin on Linux. qBittorrent, Plex, TMDB, OMDb and
Torznab adapters are written against their documented APIs and need real-world confirmation.

Windows (x64) is experimental: it builds and its unit tests run in CI, but nobody has run it on a
real Windows machine yet. Running the daemon as a service is Linux only, client hooks are
Linux and macOS only; elsewhere, run `skoop daemon` yourself.

Roadmap: re-picking a release when a download stalls, notifications (webhook / Apprise), and
quality upgrades.

## Legal

Skoop ships no indexers and no content. It is for media you have the right to download and store;
what you point it at is your responsibility. This product uses the TMDB API but is not endorsed or
certified by TMDB.

MIT.
