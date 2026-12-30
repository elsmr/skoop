---
"skoop": minor
---

Indexers can be added from lines of text (`POST /api/indexers/import`), one address each: a search URL copied from a site, or a Torznab URL with its API key. Skoop asks each once, works out whether it is JSON, RSS or Torznab and which fields hold what, and saves the ones that work. `GET /api/indexers/export` gives every indexer back as such a line, mapping and API key included; it needs `settings:write`.

No other answer has an indexer's API key in it any more: they are left out of `GET /api/indexers`, where sending an indexer back without its key keeps the saved one, and the links of releases, which can carry one, are left out of downloads and search results.

A test of an indexer is now a search, so a wrong API key shows; a web page where results should be is an error instead of no results.
