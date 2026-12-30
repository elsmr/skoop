---
"skoop": minor
---

Every setting in config.toml can also be saved over the API (`GET` and `PATCH /api/settings`), each with where it is set and whether a change waits for a restart. Metadata and subtitle keys, media servers, naming, seeding and the like count at once. What config.toml or a `SKOOP_*` variable sets still wins; the defaults `skoop init` writes no longer count as set, as with `[library]` before, so the default quality profile can be picked in the web app on a fresh install too. To pin one of those defaults, use its variable.
