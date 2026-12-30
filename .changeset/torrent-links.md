---
"skoop": minor
---

A release with only a `.torrent` link downloads through the builtin engine and qBittorrent too, not only Transmission: Skoop fetches the file, up to 20 MB, and reads its info hash; a link that redirects to a magnet works as well. The builtin engine keeps the file while it has the torrent, so a link that has expired no longer stops a download after a restart, and one that leads to another torrent by then is refused. qBittorrent also takes a magnet from an indexer that names no hash beside it.
