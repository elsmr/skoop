---
"skoop": minor
---

`skoop library organize` is reachable over the HTTP API, for the web app to review and apply. `GET /api/library/organize` (scope `library:write`, optionally `kind` or one `root`) plans without moving anything: each top-level folder or loose file with its parsed guess, the matched title or the candidates when the match is not confident, its moves, conflicts and skipped files — the same plan `skoop library organize --dry-run --json` prints. `POST /api/library/organize` takes the accepted entries by path, each optionally pinned to a chosen IMDb id, plans them again and moves the confident ones within their own root; progress arrives on `/events` as `organize`, and the reply lists what was applied, what failed and what was skipped and why; one apply runs at a time, and another sent meanwhile is refused with 409. Conflicts with files already in the library are left alone; the CLI still decides those.
