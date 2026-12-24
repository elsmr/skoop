---
"skoop": minor
---

The built-in torrent engine downloads a title bound for a library folder on another drive than its download folder into that folder's hidden `.skoop-downloads`, so the import hardlinks instead of copying and the files take their space once while they seed. Whether a release fits is checked on that drive. A drive that cannot hardlink (FAT, exFAT), an external client, or `handoff.strategy` other than `hardlink` keeps downloading to `download_dir`; `[clients.builtin] per_drive = false` turns it off. Each download now records the folder it was given (`downloadDir`, null for the client's own), so a restart resumes it there.
