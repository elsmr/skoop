---
"skoop": minor
---

Indexers can be added from lines of text (`POST /api/indexers/import`), one address each: a search URL copied from a site, or a Torznab URL with its API key. Skoop asks each once, works out whether it is JSON, RSS or Torznab and which fields hold what, and saves the ones that work. Every indexer also has its `line`, mapping and API key included, which imports back as the same indexer.

A test of an indexer is now a search, so a wrong API key shows; a web page where results should be is an error instead of no results.
