---
"skoop": patch
"@skoop/desktop": patch
---

Skoop servers and TVs are looked for on every network interface, and a server announces itself on all but virtual ones (containers, VPNs); before, the system picked one, which could be a virtual one. On Windows the app asks Windows itself for the servers on the network, so finding them no longer needs a firewall exception.
