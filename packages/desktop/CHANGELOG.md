# @skoop/desktop

## 0.4.2

### Patch Changes

- skoop@0.8.1

## 0.4.1

### Patch Changes

- Updated dependencies [355855d]
- Updated dependencies [8d8d310]
- Updated dependencies [bec9da7]
  - skoop@0.8.0

## 0.4.0

### Minor Changes

- 74c05dc: The default quality is now compact 1080p. An install where nobody ever chose a quality profile gets small 1080p x265 downloads from now on, instead of 4K, and nothing for a title that only has x264 releases. To keep 4K, choose "4K, HDR preferred" in Settings > Quality. A profile you chose stays, and so do your own profiles: one without a `base` still starts from `uhd`. The `profile = "uhd"` line that `skoop init` wrote does not count as a choice; one you typed yourself does.
- 6d56951: Logs are easy to find and survive a crash: Open Logs in the app’s menu opens their folder, which keeps those of the last starts, says how the server ended, and has the app’s own errors.
- 6d56951: The app no longer acts like a browser: no reload, print, find or zoom keys, and a right click shows Skoop’s own menu, with Cut, Copy, Paste and Select All in text fields. When its server stops, it starts again by itself; if that does not help, or a server elsewhere does not answer, you get a page with Try again.
- df89c62: TVs and other devices on your network can always find the server in the app. Allow TVs on this network is gone from its menu.

### Patch Changes

- Updated dependencies [74c05dc]
- Updated dependencies [4febecf]
- Updated dependencies [7b4319c]
- Updated dependencies [273812b]
- Updated dependencies [64efafb]
  - skoop@0.7.0

## 0.3.0

### Minor Changes

- 01f6015: The app's own server and pages are the new ones: downloads find peers from the first start, any search address can be pasted as an indexer, Play now opens the player at once, and quality lives in profiles.

### Patch Changes

- Updated dependencies [c9fc2c0]
- Updated dependencies [1ea2f28]
- Updated dependencies [f5314d9]
- Updated dependencies [86d1923]
- Updated dependencies [6ac5377]
- Updated dependencies [e8d2845]
- Updated dependencies [379bab4]
- Updated dependencies [adcff68]
- Updated dependencies [8bde286]
  - skoop@0.6.0

## 0.2.1

### Patch Changes

- The Windows and macOS builds are signed with Skoop's own certificate. Both systems still warn when you first open a download, but you can now check that it comes from here: the README has the certificate's fingerprint, and how to open the app.

## 0.2.0

### Minor Changes

- The Windows installer is one small window with the logo and a progress bar: no pages to click through, no admin prompt, and Skoop opens when it is done. Installing over a running Skoop closes it first, and replacing a newer version asks before it does. There is no separate .msi anymore.
- The app icon is the red Skoop logo itself, without the square behind it. macOS 26 and later draw it on their own light or dark plate.
- The desktop app remembers the servers you connect to. Settings › Server and the page the app opens with list them by name and address: click one to switch, ✕ to forget it, or add another. This computer's own server has a switch there and keeps running while the window shows another server; before, connecting elsewhere stopped it. The server you used last is still the one the app opens with. Only the server the window is connected to can ask the app for anything; one used earlier no longer can.
- On Windows the desktop app's title bar and Skoop's top bar are one: no menu bar and no frame above the page, with minimize, maximize and close at its right. What the menu bar had is under the ⋯ beside them, with the same shortcuts for Settings and Switch Server, and the player closes with a back arrow at the left, away from the window's own close button. On Linux the menu bar goes the same way and the system's title bar stays. With a server older than this the window keeps the system's title bar; on Windows the entries are then in that bar's right-click menu.

### Patch Changes

- Links that leave Skoop, such as IMDb, a tracker's page and the app's own update, open in your browser. They did nothing before.
- On Windows the window is opaque: what is behind it no longer shows through the player before the first frame or after the last.
- A server you connect to can only control playback. Its page could send the built-in player any command, some of which start programs or write files on your computer; now it can load that server's own files, seek, pause, stop, set the volume and set up subtitles, and nothing else.
- Connecting to an address that redirects, such as `skoop.example.com` to `https://skoop.example.com`, works: the app follows it, where before Settings said a command was not allowed and playback never started. It does so on the same host only. A redirect to another address, an address that is not a Skoop server, or one that does not answer within 15 seconds is refused with a message that names it. A server at an IPv6 address can be connected to as well.
- The first pages say less. Signing in, claiming a server, making the first account, signing in a TV and letting an app in are down to what you need to decide. In the desktop app, Connect to a server shows the servers on your network as rows to pick, apart from the box for an address.
- On Windows, scroll bars lie over the page and show while you scroll or point at them, instead of taking up room all the time.
- Skoop servers and TVs are looked for on every network interface, and a server announces itself on all but virtual ones (containers, VPNs); before, the system picked one, which could be a virtual one. On Windows the app asks Windows itself for the servers on the network, so finding them no longer needs a firewall exception.
- The help beside Set up Skoop here is shorter. It says that Skoop only runs while the computer is on, and links to how to set up a server that is always on.
- On Windows, `skoop.exe` carries Skoop's name, version and icon, so a firewall prompt and Task Manager say Skoop instead of Bun.
