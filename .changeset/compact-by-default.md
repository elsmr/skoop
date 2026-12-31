---
"skoop": minor
"@skoop/desktop": minor
---

The default quality is now compact 1080p. An install where nobody ever chose a quality profile gets small 1080p x265 downloads from now on, instead of 4K, and nothing for a title that only has x264 releases. To keep 4K, choose "4K, HDR preferred" in Settings > Quality. A profile you chose stays, and so do your own profiles: one without a `base` still starts from `uhd`. The `profile = "uhd"` line that `skoop init` wrote does not count as a choice; one you typed yourself does.
