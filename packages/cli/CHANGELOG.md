# skoop

## 0.8.1

### Patch Changes

- Updated dependencies [e058bd5]
  - @skoop/web@0.5.1

## 0.8.0

### Minor Changes

- 355855d: Downloads go straight to another drive on exFAT and NTFS too, and are there once: on exFAT, which has no hardlinks, a finished film is renamed into the library and shared from there. They no longer stand still for minutes while the drive is filled with zeros, and names these drives can't have are changed. When a drive is unplugged its downloads wait and say so, and go on when it is back.
- 8d8d310: The server on its own is no longer released for macOS: no download, Homebrew formula or `skoop daemon install` there. On a Mac, the desktop app brings the server.
- bec9da7: With several library folders, Settings › Library has a choice where new movies and series are saved, with the free space of each folder. A library folder ending in `/*` in the config file or the environment is every folder right inside it, for a server that mounts drives there. Two folders of one disk that are mounted separately, as in a container, no longer make Skoop keep a second copy of each download.

### Patch Changes

- Updated dependencies [355855d]
- Updated dependencies [bec9da7]
  - @skoop/web@0.5.0

## 0.7.0

### Minor Changes

- 74c05dc: The default quality is now compact 1080p. An install where nobody ever chose a quality profile gets small 1080p x265 downloads from now on, instead of 4K, and nothing for a title that only has x264 releases. To keep 4K, choose "4K, HDR preferred" in Settings > Quality. A profile you chose stays, and so do your own profiles: one without a `base` still starts from `uhd`. The `profile = "uhd"` line that `skoop init` wrote does not count as a choice; one you typed yourself does.
- 7b4319c: Adding an indexer by an address without a search in it tries `q`, `query` and `search`, and keeps the one that really searches.

### Patch Changes

- 4febecf: Files are safe when something goes wrong halfway: a copy that was cut short no longer counts as the imported film, a library file is replaced only once its replacement is there, and a folder that cannot be read is not deleted as empty. On Windows, a file another program has open is tried again, and a failure in the background no longer stops the server.
- 273812b: MDBList works again: its key can be tested and saved, and its scores are filled in.
- 64efafb: The server no longer stops on Windows when a poster's file is in use, and several lookups of one title at once keep its poster.
- Updated dependencies [df89c62]
- Updated dependencies [a8e0c08]
- Updated dependencies [e561269]
  - @skoop/web@0.4.0

## 0.6.0

### Minor Changes

- c9fc2c0: More search addresses can be pasted as an indexer: ones with the search word in their path, like `/search/dune/` or `/keywords:dune:format:json/`, ones that mark its place the way other programs do, like `{searchTerms}` or `%s`, and any address of a search for `1080p`. A category nobody filled in is left out of the address instead of sent empty, which some sites answered with a web page. Sizes and seeders are found under short names like `s` and `se` too, so the better seeded release wins.
- 6ac5377: Everything about quality now lives in a profile. There are three new built-in ones, 4K without HDR, compact 4K and 720p, and you can edit the built-in profiles and undo that again. A profile's editor also has its spoken languages, words to reject, fewest seeders and bitrates, under Advanced. The rules you could set over every profile in Settings > Quality are gone from the app, and any you had saved there no longer count: set them in a profile. The log names them once. `[quality]` in config.toml works as before, but a profile there named like a built-in one now takes its place, where it was ignored.
- adcff68: A new install finds peers much sooner: Settings › Trackers starts with a few public trackers, for indexers that give only a hash. Downloads that were started without any get them when Skoop restarts. Save an empty list to use none.

### Patch Changes

- 1ea2f28: An MDBList key works whatever else MDBList puts in its answer, and when it does not, the check says what MDBList said: a used-up day or a blocked account no longer reads as a refused key.
- f5314d9: On Windows, TVs are looked for and Skoop announces itself on the right network interface.
- 86d1923: A download in the built-in engine that is still looking for its first peer shows its trackers, instead of saying that its client does not report them.
- e8d2845: Signing out of a server in the desktop app shows your other servers, if you have any, instead of the sign-in page of the one you left.
- 379bab4: Title info lists TVmaze and Cinemeta too, which need no key: they are on, and can be switched off. OpenSubtitles needs only its API key; a username and password you saved before are ignored. Without them a free key gets 5 downloads a day. Setup offers to organize only when your folders hold something to organize.
- 8bde286: On a wide window the library uses all of it: rows run to the window's edges and show more titles. Closing the player now stops it; to keep it playing in a corner, turn that on in Settings > Playback. The search button's tooltip shows its shortcut on Windows and Linux too, and the number on the downloads button no longer covers the icon.
- Updated dependencies [c9fc2c0]
- Updated dependencies [eb0b1ed]
- Updated dependencies [6ac5377]
- Updated dependencies [f07094b]
- Updated dependencies [e8d2845]
- Updated dependencies [454c121]
- Updated dependencies [379bab4]
- Updated dependencies [adcff68]
- Updated dependencies [8bde286]
  - @skoop/web@0.3.0

## 0.5.1

### Patch Changes

- The Windows and macOS builds are signed with Skoop's own certificate. Both systems still warn when you first open a download, but you can now check that it comes from here: the README has the certificate's fingerprint, and how to open the app.

## 0.5.0

### Minor Changes

- On Windows, trickplay decodes and scales on the GPU with d3d11va (any vendor), then qsv or cuda when ffmpeg has them; `[hwaccel] mode = "d3d11va"` forces it.
- Indexers can be added from lines of text (`POST /api/indexers/import`), one address each: a search URL copied from a site, or a Torznab URL with its API key. Skoop asks each once, works out whether it is JSON, RSS or Torznab and which fields hold what, and saves the ones that work. `GET /api/indexers/export` gives every indexer back as such a line, mapping and API key included; it needs `settings:write`.

  No other answer has an indexer's API key in it any more: they are left out of `GET /api/indexers`, where sending an indexer back without its key keeps the saved one, and the links of releases, which can carry one, are left out of downloads and search results.

  A test of an indexer is now a search, so a wrong API key shows; a web page where results should be is an error instead of no results.

- Sign in with your own provider: Skoop can offer sign-in at any OpenID Connect provider, such as Authentik, Keycloak or Pocket ID, next to passwords. Set `[auth.oidc]` in config.toml, or the same by environment, and the login page gets a "Sign in with …" button, also when you approve a TV or an app. It needs https for the provider and for Skoop. Someone new becomes a viewer, or your provider's groups decide who gets in and as what (`owner_groups`, `manager_groups`, `viewer_groups`). If you already have an account in Skoop, link the two under Settings → General first, or you get a second one; for a linked account the groups can lower the role, never raise it. Signing out at the provider can sign you out of Skoop too, once you give it Skoop's logout address. The README has the setup, and notes per provider. Passwords and existing accounts stay as they are.
- `skoop library organize` is reachable over the HTTP API, for the web app to review and apply. `GET /api/library/organize` (scope `library:write`, optionally `kind` or one `root`) plans without moving anything: each top-level folder or loose file with its parsed guess, the matched title or the candidates when the match is not confident, its moves, conflicts and skipped files — the same plan `skoop library organize --dry-run --json` prints. `POST /api/library/organize` takes the accepted entries by path, each optionally pinned to a chosen IMDb id, plans them again and moves the confident ones within their own root; progress arrives on `/events` as `organize`, and the reply lists what was applied, what failed and what was skipped and why; one apply runs at a time, and another sent meanwhile is refused with 409. Conflicts with files already in the library are left alone; the CLI still decides those.
- The built-in torrent engine downloads a title bound for a library folder on another drive than its download folder into that folder's hidden `.skoop-downloads`, so the import hardlinks instead of copying and the files take their space once while they seed. Whether a release fits is checked on that drive. A drive that cannot hardlink (FAT, exFAT), an external client, or `handoff.strategy` other than `hardlink` keeps downloading to `download_dir`; `[clients.builtin] per_drive = false` turns it off. Each download now records the folder it was given (`downloadDir`, null for the client's own), so a restart resumes it there.
- Config and data live where each platform keeps them: `~/Library/Application Support/skoop` on macOS, `%APPDATA%\skoop` for config and `%LOCALAPPDATA%\skoop` for data on Windows, and on Linux `~/.config/skoop` and `~/.local/share/skoop` as before. An install on macOS or Windows that already has `~/.config/skoop` or `~/.local/share/skoop` keeps using each that exists; nothing is moved. `SKOOP_CONFIG_DIR` and `SKOOP_DATA_DIR` choose either dir on their own and win over `SKOOP_HOME`.
- Your provider can send people to Skoop by itself, with SCIM 2.0 at `/scim/v2`: it makes them before they first sign in, and someone turned off or removed there is out of Skoop at once, on every browser, TV and cast; a file already open plays to its end. With `owner_groups`, `manager_groups` or `viewer_groups` in `[auth.scim]`, its groups set the role at once instead of at the next sign-in. It sees and changes only people it sent itself, or who sign in with it already; local accounts are never touched, and what someone watched stays. Set `[auth.scim]` with a token and the last day it works; owners are warned from 30 days before. It needs `[auth.oidc]` and https. With groups set there, someone the provider hasn't sent can sign in only by groups in `[auth.oidc]`. The README says what to enter at the provider, and in which order, so that nobody is signed out on the way.
- Several Skoop servers can share a network and a machine. A server announces itself over mDNS (`_skoop._tcp`) only when `daemon.listen` is beyond loopback; a default install on 127.0.0.1 stays quiet. Each server keeps a random id in its data dir (`server.id`) and announces itself as `<hostname>-<id>` with its id, name, version and API level (`api`), so two servers on one host no longer clash. `skoop servers [--json] [--timeout <s>]` lists the servers on the network. A daemon that cannot bind `daemon.listen` names the address, and says so when another Skoop server already holds it.
- Every setting in config.toml can also be saved over the API (`GET` and `PATCH /api/settings`), each with where it is set and whether a change waits for a restart. Metadata and subtitle keys, media servers, naming, seeding and the like count at once. What config.toml or a `SKOOP_*` variable sets still wins; the defaults `skoop init` writes no longer count as set, as with `[library]` before, so the default quality profile can be picked in the web app on a fresh install too. To pin one of those defaults, use its variable.
- Settings has a page for the network (where Skoop answers, the addresses people open it on, the log) and one for signing in (how long a sign-in lasts, your own OpenID Connect provider, people sent over SCIM). A new provider is asked before it is saved. A change that would shut you out, open Skoop to the network or let more people in says so first, and how to get back in.
- Keys and services are set in the app. Settings has a page for title info (TMDB, OMDb and MDBList keys), one for subtitle search (SubDL, OpenSubtitles, languages) and one for Jellyfin and Plex; finding the intro and credits, and previews on the progress bar, are under Playback. A key is tried when you save it, and a wrong one is said to be wrong. What the config file or a variable sets shows a lock.
- A release with only a `.torrent` link downloads through the builtin engine and qBittorrent too, not only Transmission: Skoop fetches the file, up to 20 MB, and reads its info hash; a link that redirects to a magnet works as well. The builtin engine keeps the file while it has the torrent, so a link that has expired no longer stops a download after a restart, and one that leads to another torrent by then is refused. qBittorrent also takes a magnet from an indexer that names no hash beside it.
- An owner can turn someone off under Settings → Users: they are signed out everywhere at once and can't get in any more, with a password or at your provider, while their role, settings and what they watched stay for when they are turned on again. Someone who loses every group that lets them in at your provider is now turned off at their next sign-in there, so a password no longer lets them in either; a group that lets them in turns them on again. `skoop claim <owner>` turns that owner on again. A request held half-sent since before someone was turned off, removed or given a lower role no longer goes through once it is finished.
- The web app is rebuilt around wide 16:9 art and opens dark unless you picked a theme. Home (`/`) spotlights what you were watching, else the newest episode or arrival, then rows: Continue watching, Getting ready, Recently added, your saved shelves, Top rated, genres and more; Settings › Home turns the spotlight off. The full library moves to `/library`, so an old `/?genre=…` bookmark now lands on Home. Movies and Series are one shelf that reads its filters as a sentence: genres in or out, decades, cast, director and watch state behind one Filter button, a sort control, all in the URL, and Save as shelf pins it to Home. A title grows out of its card into a page with Play or Resume first, episodes as rows, and links to what else in your library shares its director, cast, decade or genres. One search field (`/`, ⌘K or `a`; `/add` opens it) finds titles in the library and adds them from the catalogue, and reads qualifiers such as `genre:`, `-genre:`, `cast:`, `director:`, `is:`, `type:`, `res:` and `rating:`, completing them with counts. The downloads tray says where each title is in plain words, with Play for what can play already. The player pops out into its own window with P (or into the corner with I), and can do so by itself when you switch tabs if you turn that on in Settings. Marking watched, hiding and turning auto-download off say what they did with an Undo. Titles now know their directors, and library and download rows in the API carry each title's cast and directors.

  It also takes on a new look, shared with the TV app: warm dark surfaces, each title's art colouring the page and the glow around its card, one red for Play, and a white focus ring. A long title glides once to show its end when its card is active, as on the TV. Each card's ⋯ menu lists its shortcuts (P, ⇧P, W, ⌫), and removing a title from the library asks first. The header's settings button is now your avatar, opening Downloads, Settings and Sign out.

### Patch Changes

- A quality rule that sets only one end of a bitrate window, such as at most 1.5 Mbps for 1080p, works when the profile's own other end lies past it. It used to reject every release of that resolution.
- An install can be claimed for as long as it has no owner. Users brought over with `skoop library import` before that no longer lock it: the setup code and `skoop claim` still make the owner. Claiming with the name of an existing user says the name is taken, and two claims at once make one owner.
- The torrent client's saved password is no longer sent back to the browser. Saving the client again without one keeps it, as long as the address and user stay the same.
- A config.toml without `[library]` is valid: the roots are then the defaults, which the web app's Settings › Library replaces.
- Only the user Skoop runs as can read its database, which holds keys and secrets. An existing one is changed at the next start; on Windows nothing changes.
- After a change of `clients.builtin.download_dir`, what is still downloading or seeding stays in the folder it started in instead of being downloaded again into the new one.
- After a new password, or signing a device out, an access token still out can no longer be traded for a media token that lasts `auth.media_hours`.
- A series nobody has started has Play on its card in the web app and on the TV also when the metadata does not know the episodes on disk, or could not be reached. It starts at the first one on disk, a special only when there is nothing else.
- Security: one request with a great many form fields, sent by anyone who can reach Skoop and without signing in, could freeze the server for seconds to minutes. Such a request is now refused at once.
- `skoop daemon` exits with code 4 when its listen address is taken, by another Skoop or anything else, so whatever starts it can tell that from other failures.
- A title downloaded, organized in the web app or deleted while the server runs has the right episode count, resolution, subtitles and Play in the web app and on the TV within moments, and the filters go by them. That took a restart. `skoop library organize` on the command line still does.
- The app no longer sends you to a config file. Only a lock names it, on something that is set there; Settings › System and the hints on Home point to the page in the app instead. `GET /api/health` no longer has `configFile`; `skoop doctor` still says where the file is.
- A reject word in a quality profile is matched as written. One like `(` no longer makes every search fail or stops the daemon, and a bitrate window that starts at 0 no longer spoils the order of the releases.
- Removing someone, giving them a new password or signing a device or app out now takes effect on their next request, a playing film included; it used to take up to `auth.access_minutes`. A lower role does too. A cast already playing goes on until its person is removed.
- Skoop servers and TVs are looked for on every network interface, and a server announces itself on all but virtual ones (containers, VPNs); before, the system picked one, which could be a virtual one. On Windows the app asks Windows itself for the servers on the network, so finding them no longer needs a firewall exception.
- The daemon writes setup.code before it answers any request, and a rotated code before the 403 that rotated it, so a reader that waits for /health always gets the current code.
- Setup says what each step is for under its title, and offers OMDb and MDBList beside TMDB for title info. The indexer page says what can be pasted, Jackett and Prowlarr links included, and asks for the API key when a link comes without one. How trying a key went is an icon in its field: point at it, focus it or tap it to see why it failed.
- Signing out in the web app now ends the sign-in on the server too. Its refresh token kept working for up to `auth.refresh_days`, because the browser never sent it to the sign-out address. Your other browsers, TVs and apps stay signed in, a film already sent to a TV plays on, and another site can no longer sign you out.
- Specials come after every season when you press Play: a series' page and its downloads start at the first regular episode, as its card does, and a special is only next up once every regular episode on disk is watched, or when you stopped partway into it. They used to come first.
- A TV code you approved or denied no longer counts as waiting. Signing in a sixth TV within ten minutes was refused, with "5 sign-ins are already waiting", when none was.
- A release from an indexer that gives no seeder count can be picked automatically. It was taken for one with no seeders and refused; now it ranks below a comparable release with enough of them. A known count under `min_seeders` is still refused.
- A new user no longer gets the id of a deleted one, with which an access token the deleted person still held worked as the new user until it expired. New users get a random id; existing ones keep theirs.
- Signing in, making the first account and adding a user all ask for a username; the field was called Name. A refused sign-in or a taken name says username too.
- `skoop claim <owner>` gives an owner who is locked out a new password, from a terminal on the machine Skoop runs on, and signs them out everywhere. Approving a TV no longer says now and then that the right code has expired. A page or TV that is open stops getting live updates as soon as its sign-in ends; until now it went on for as long as it stayed open.
- A duration in config.toml that is not a whole number, like `stuck_after_min = 1.5`, is reported by name instead of stopping the daemon with a crash.
- On Windows, a first start of the server no longer ends silently while the torrent engine starts.
- On Windows, `skoop.exe` carries Skoop's name, version and icon, so a firewall prompt and Task Manager say Skoop instead of Bun.
- Updated dependencies [ac979b2]
- Updated dependencies [d0b91c7]
- Updated dependencies [164e18e]
- Updated dependencies [b34ab12]
- Updated dependencies [1556e35]
- Updated dependencies [2be2689]
- Updated dependencies [e09e003]
- Updated dependencies [7dd9b1d]
- Updated dependencies [34415fc]
- Updated dependencies [c43268c]
- Updated dependencies [e62bfbe]
- Updated dependencies [0b3329c]
- Updated dependencies [f7b8382]
- Updated dependencies [6ba3e5c]
- Updated dependencies [b468832]
- Updated dependencies [afcdf65]
- Updated dependencies [8a8ee20]
- Updated dependencies [c87f5d0]
- Updated dependencies [a73b858]
- Updated dependencies [1a85f27]
- Updated dependencies [e75e1e8]
- Updated dependencies [4624ba7]
- Updated dependencies [a312ee5]
- Updated dependencies [5b29c9d]
- Updated dependencies [2efe4de]
- Updated dependencies [8b0029e]
- Updated dependencies [b72fe8e]
- Updated dependencies [cd435ee]
- Updated dependencies [dc70d1b]
- Updated dependencies [c87f5d0]
- Updated dependencies [b1c911d]
- Updated dependencies [a73b858]
- Updated dependencies [fddc8ca]
- Updated dependencies [6ba3e5c]
- Updated dependencies [efd8fbc]
  - @skoop/web@0.2.0

## 0.4.0

### Minor Changes

- Lists are lean and paged, in the API and over MCP alike. `GET /api/downloads`, `/api/library`, `/api/follows` and `/api/search` (and `list_downloads`, `list_library`, `list_follows`, `search_titles`) take `limit` and `offset` (50 by default, 20 for search, at most 500) and answer `{ rows, total }` instead of a bare array; ask again with `offset` moved on while short of `total`. `/api/downloads` also takes `state` for every download in one state however old, `downloading` for those in flight. A download in a list carries its title as a card shows it, its subtitles as a count (`{ done, pending, failed }`), its release without the magnet and its torrent's files by name (`{ key, name, bytes, doneBytes }`); `GET /api/downloads/:id` keeps the whole title, every enrichment, the magnet and the files' paths. Library rows carry the same card title, and search hits leave out the cast, ids and tagline; `GET /api/items/:imdb` has them. `/api/status` and the live `status` and `library` events stay complete, with the same lean rows. API clients reading those lists must read `rows`, page, and fetch the detail for what moved there; the TV app is updated to match. A tool call or API request that takes longer than ten seconds — a search across slow indexers, a provider retrying — now gets its answer instead of a dropped connection.
- MCP clients that register themselves (RFC 7591) can now connect, desktop apps among them. A client posts its name and redirect URIs to `/oauth/register`, advertised as `registration_endpoint` in the authorization server metadata, and gets a `client_id` and no secret: only public clients, redirects to https or to a loopback port on this computer. From then on it signs in like a client with a metadata document, through the consent page, which marks it unverified since anyone can use any name; Settings › Devices lists it by that name and revokes it alike. Each address may register ten clients an hour, and a client nobody approved within a day is forgotten.

### Patch Changes

- The title page follows downloads as they happen: an episode's progress moves without a reload, and an episode that finishes turns into one in the library on its own. An episode that already plays while it downloads looks like any other you can watch, with a thin line under its still for how much of it is here (hover or focus it for the figure); one that cannot play yet stays quiet and says how far along it is, or that it is waiting. Next up and a movie's Play say the same in a line of small print, and a season's heading counts the episodes still arriving.

## 0.3.0

### Minor Changes

- Skoop is an MCP server: point an MCP client (Claude, an IDE, any client that speaks the 2025-11-25 spec) at `https://<your Skoop>/mcp` and it can search titles, see the library and downloads, add, pause, swap and remove downloads, follow series, and delete titles, seasons or episodes, within what your account may do. The client signs in through Skoop itself: it is identified by its client metadata document, you approve it on a consent page that shows where it comes from and lets you pick which permissions it gets, and its tokens are good only for what you approved. Settings → Devices lists connected apps and revokes them, changing a password signs that user out everywhere, and sign-in is throttled after repeated wrong passwords. The JSON API's shapes are now one table of operations, and a few requests it used to accept loosely are refused: `?keepFiles=maybe`, ids of 0 or below, and numbers written as `0x1` or `1e2`.

## 0.2.0

### Minor Changes

- Play now: a title can play while it downloads. Play now in Add, on the title page and beside each release in the picker starts a download and opens the player at once; it plays from the start once its first seconds are on disk (Matroska and MP4), with subtitles found while it waits, and the timeline grows with the download, in the browser or on the TV. A download that is slower than the video asks for more peers by itself. Play now always downloads through Skoop's own engine. Playing while downloading is on by default when Skoop downloads by itself, and off when qBittorrent or Transmission is set up, so a client you keep behind a VPN is not bypassed without you knowing; turn it on or off in Settings → Playback or with `[playback] stream_while_downloading`. A download's details list its peers with their speed, and offer Find more peers and Add peer. `[clients.builtin] trackers` adds public trackers to every public torrent.

## 0.1.4

### Patch Changes

- The app calls itself Skoop, with a capital, wherever you read it: the web app, the TV app, CLI help and messages, and the docs. The `skoop` command is unchanged.

## 0.1.3

### Patch Changes

- The Docker image comes in variants: the default with Intel and AMD drivers, and smaller -intel, -amd and -slim tags (IMAGE_VARIANT in .env). Bun is 1.4.5 everywhere.

## 0.1.2

### Patch Changes

- New and re-added titles appear in open apps, the TV included, without a reload; the player rebuilds an index gone stale when it asks for one; the subtitle menu offers every track when a file has five or fewer; the TV's Settings › This TV has Reload.

## 0.1.1

### Patch Changes

- The TV app installs from a signed release APK and shows its own and the server's version under Settings › This TV; signing a TV in again replaces its old session; Windows builds are experimental.
