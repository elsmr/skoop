---
"skoop": minor
---

Play now: a title can play while it downloads. Play now in Add, on the title page and beside each release in the picker starts a download and opens the player at once; it plays from the start once its first seconds are on disk (Matroska and MP4), with subtitles found while it waits, and the timeline grows with the download, in the browser or on the TV. A download that is slower than the video asks for more peers by itself. Play now always downloads through Skoop's own engine. Playing while downloading is on by default when Skoop downloads by itself, and off when qBittorrent or Transmission is set up, so a client you keep behind a VPN is not bypassed without you knowing; turn it on or off in Settings → Playback or with `[playback] stream_while_downloading`. A download's details list its peers with their speed, and offer Find more peers and Add peer. `[clients.builtin] trackers` adds public trackers to every public torrent.
