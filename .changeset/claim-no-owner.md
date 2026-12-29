---
"skoop": patch
"@skoop/web": patch
---

An install can be claimed for as long as it has no owner. Users brought over with `skoop library import` before that no longer lock it: the setup code and `skoop claim` still make the owner. Claiming with the name of an existing user says the name is taken, and two claims at once make one owner.
