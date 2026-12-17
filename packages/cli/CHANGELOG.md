# skoop

## 0.3.0

### Minor Changes

- Skoop is an MCP server: point an MCP client (Claude, an IDE, any client that speaks the 2025-11-25 spec) at `https://<your Skoop>/mcp` and it can search titles, see the library and downloads, add, pause, swap and remove downloads, follow series, and delete titles, seasons or episodes, within what your account may do. The client signs in through Skoop itself: it is identified by its client metadata document, you approve it on a consent page that shows where it comes from and lets you pick which permissions it gets, and its tokens are good only for what you approved. Settings → Devices lists connected apps and revokes them, changing a password signs that user out everywhere, and sign-in is throttled after repeated wrong passwords. The JSON API's shapes are now one table of operations, and a few requests it used to accept loosely are refused: `?keepFiles=maybe`, ids of 0 or below, and numbers written as `0x1` or `1e2`.

## 0.2.0

### Minor Changes

- Play now: a title can play while it downloads. Play now in Add, on the title page and beside each release in the picker starts a download and opens the player at once; it plays from the start once its first seconds are on disk (Matroska and MP4), with subtitles found while it waits, and the timeline grows with the download, in the browser or on the TV. A download that is slower than the video asks for more peers by itself. Play now always downloads through Skoop's own engine. Playing while downloading is on by default when Skoop downloads by itself, and off when qBittorrent or Transmission is set up, so a client you keep behind a VPN is not bypassed without you knowing; turn it on or off in Settings → Playback or with `[playback] stream_while_downloading`. A download's details list its peers with their speed, and offer Find more peers and Add peer. `[clients.builtin] trackers` adds public trackers to every public torrent.

## 0.1.4

### Patch Changes

- The app calls itself Skoop, with a capital, wherever you read it: the web app, the TV app, CLI help and messages, and the docs. The `skoop` command is unchanged.

## 0.1.3

### Patch Changes

- The Docker image comes in variants: the default with Intel and AMD drivers, and smaller -intel, -amd and -slim tags (IMAGE_VARIANT in .env). Bun is 1.4.5 everywhere.

## 0.1.2

### Patch Changes

- New and re-added titles appear in open apps, the TV included, without a reload; the player rebuilds an index gone stale when it asks for one; the subtitle menu offers every track when a file has five or fewer; the TV's Settings › This TV has Reload.

## 0.1.1

### Patch Changes

- The TV app installs from a signed release APK and shows its own and the server's version under Settings › This TV; signing a TV in again replaces its old session; Windows builds are experimental.
