---
"skoop": patch
---

A quality rule that sets only one end of a bitrate window, such as at most 1.5 Mbps for 1080p, works when the profile's own other end lies past it. It used to reject every release of that resolution.
