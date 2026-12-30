---
"skoop": patch
"@skoop/web": patch
---

The app no longer sends you to a config file. Only a lock names it, on something that is set there; Settings › System and the hints on Home point to the page in the app instead. `GET /api/health` no longer has `configFile`; `skoop doctor` still says where the file is.
