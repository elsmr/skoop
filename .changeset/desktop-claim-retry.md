---
"@skoop/web": patch
---

In the desktop app, if its own server refuses the account because the code changed, the page asks the app for the current one and tries again; if that fails too it says so and the button retries, instead of asking for a setup code.
