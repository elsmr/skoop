---
"skoop": patch
---

The daemon writes setup.code before it answers any request, and a rotated code before the 403 that rotated it, so a reader that waits for /health always gets the current code.
