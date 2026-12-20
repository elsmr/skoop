---
"skoop": minor
---

Several Skoop servers can share a network and a machine. A server announces itself over mDNS (`_skoop._tcp`) only when `daemon.listen` is beyond loopback; a default install on 127.0.0.1 stays quiet. Each server keeps a random id in its data dir (`server.id`) and announces itself as `<hostname>-<id>` with its id, name and version, so two servers on one host no longer clash. `skoop servers [--json] [--timeout <s>]` lists the servers on the network, and the TV app lists each once. A daemon that cannot bind `daemon.listen` names the address, and says so when another Skoop server already holds it.
