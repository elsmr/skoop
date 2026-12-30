---
"@skoop/desktop": patch
---

Connecting to an address that redirects, such as `skoop.example.com` to `https://skoop.example.com`, works: the app follows it, where before Settings said a command was not allowed and playback never started. It does so on the same host only. A redirect to another address, an address that is not a Skoop server, or one that does not answer within 15 seconds is refused with a message that names it. A server at an IPv6 address can be connected to as well.
