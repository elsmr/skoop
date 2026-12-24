---
"skoop": patch
---

`skoop daemon` exits with code 4 when its listen address is taken, by another Skoop or anything else, so whatever starts it can tell that from other failures.
