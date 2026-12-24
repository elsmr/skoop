---
"skoop": minor
---

Config and data live where each platform keeps them: `~/Library/Application Support/skoop` on macOS, `%APPDATA%\skoop` for config and `%LOCALAPPDATA%\skoop` for data on Windows, and on Linux `~/.config/skoop` and `~/.local/share/skoop` as before. An install on macOS or Windows that already has `~/.config/skoop` or `~/.local/share/skoop` keeps using each that exists; nothing is moved. `SKOOP_CONFIG_DIR` and `SKOOP_DATA_DIR` choose either dir on their own and win over `SKOOP_HOME`.
