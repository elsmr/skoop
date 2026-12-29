---
"skoop": patch
---

Signing out in the web app now ends the sign-in on the server too. Its refresh token kept working for up to `auth.refresh_days`, because the browser never sent it to the sign-out address. Your other browsers, TVs and apps stay signed in, a film already sent to a TV plays on, and another site can no longer sign you out.
