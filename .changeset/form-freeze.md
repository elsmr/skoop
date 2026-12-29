---
"skoop": patch
---

Security: one request with a great many form fields, sent by anyone who can reach Skoop and without signing in, could freeze the server for seconds to minutes. Such a request is now refused at once.
