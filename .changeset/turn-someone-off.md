---
"skoop": minor
"@skoop/web": minor
---

An owner can turn someone off under Settings → Users: they are signed out everywhere at once and can't get in any more, with a password or at your provider, while their role, settings and what they watched stay for when they are turned on again. Someone who loses every group that lets them in at your provider is now turned off at their next sign-in there, so a password no longer lets them in either; a group that lets them in turns them on again. `skoop claim <owner>` turns that owner on again. A request held half-sent since before someone was turned off, removed or given a lower role no longer goes through once it is finished.
