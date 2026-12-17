---
"skoop": minor
---

Skoop is an MCP server: point an MCP client (Claude, an IDE, any client that speaks the 2025-11-25 spec) at `https://<your Skoop>/mcp` and it can search titles, see the library and downloads, add, pause, swap and remove downloads, follow series, and delete titles, seasons or episodes, within what your account may do. The client signs in through Skoop itself: it is identified by its client metadata document, you approve it on a consent page that shows where it comes from and lets you pick which permissions it gets, and its tokens are good only for what you approved. Settings → Devices lists connected apps and revokes them, changing a password signs that user out everywhere, and sign-in is throttled after repeated wrong passwords. The JSON API's shapes are now one table of operations, and a few requests it used to accept loosely are refused: `?keepFiles=maybe`, ids of 0 or below, and numbers written as `0x1` or `1e2`.
