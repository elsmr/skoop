# @skoop/tv

## 0.6.1

### Patch Changes

- 8d8d310: Titles still downloading show on the TV, in a row of their own. The brightness of subtitles now also works on the black bars above and below the picture.

## 0.6.0

### Minor Changes

- 098300e: A title's page looks like the one on the web: the art across the top with the title and buttons on it, the story and who made it underneath, and the episodes in a compact list with the next one marked.

## 0.5.0

### Minor Changes

- The TV app adds titles as well as plays them. Search shows what is in your library and, below it, what you could add from the catalogue; hold OK on a catalogue title for Play now or Add to library, or press OK to open it. A title that is not in your library offers Play now (while play while downloading is on) or Add to library, a series also Follow, and says it is not in your library yet. Play now opens the player at once, which waits while the download finds peers and its first seconds, then plays. Viewers see only their library.
- The TV app says and shows things the way the web app now does. Connecting says less, shows the servers on your network or that none answered, and the keyboard no longer hides what went wrong with an address you typed. The sign-in code names the page to open; the menu it pointed to is gone. An empty library offers Add a title. Continue watching includes a show you follow with a new episode this week. A title page shows the seasons or length, how much is left of what you were watching, and lengths read 1h 35m.
- The TV player has a new set of controls. Skipping moves the picture itself: every press of ← or → shows where you are, a pill on the bar counts it up (+30s, +2:10), holding goes faster, OK plays from there and Back returns to where you were. The bar sets the intro and the credits apart and shows how much of a file still downloading is here, and a skip stops there. Next episode is always one press away and says what it is, a panel lists the season's episodes, the clock switches between total and time left and says when it ends, and a paused film has a play button in the middle. Subtitles and their style are one panel whose settings change in place, with more sizes and a new Height; the Large preset is gone, and whoever used it keeps its size. Audio and subtitles you pick carry on to the next episode.
- The web app is rebuilt around wide 16:9 art and opens dark unless you picked a theme. Home (`/`) spotlights what you were watching, else the newest episode or arrival, then rows: Continue watching, Getting ready, Recently added, your saved shelves, Top rated, genres and more; Settings › Home turns the spotlight off. The full library moves to `/library`, so an old `/?genre=…` bookmark now lands on Home. Movies and Series are one shelf that reads its filters as a sentence: genres in or out, decades, cast, director and watch state behind one Filter button, a sort control, all in the URL, and Save as shelf pins it to Home. A title grows out of its card into a page with Play or Resume first, episodes as rows, and links to what else in your library shares its director, cast, decade or genres. One search field (`/`, ⌘K or `a`; `/add` opens it) finds titles in the library and adds them from the catalogue, and reads qualifiers such as `genre:`, `-genre:`, `cast:`, `director:`, `is:`, `type:`, `res:` and `rating:`, completing them with counts. The downloads tray says where each title is in plain words, with Play for what can play already. The player pops out into its own window with P (or into the corner with I), and can do so by itself when you switch tabs if you turn that on in Settings. Marking watched, hiding and turning auto-download off say what they did with an Undo. Titles now know their directors, and library and download rows in the API carry each title's cast and directors.

  It also takes on a new look, shared with the TV app: warm dark surfaces, each title's art colouring the page and the glow around its card, one red for Play, and a white focus ring. A long title glides once to show its end when its card is active, as on the TV. Each card's ⋯ menu lists its shortcuts (P, ⇧P, W, ⌫), and removing a title from the library asks first. The header's settings button is now your avatar, opening Downloads, Settings and Sign out.

### Patch Changes

- Next in the player puts specials last, as Play does: after the last regular episode it offers the first special on disk, and after the last special nothing. It offered nothing after the last episode, and went from the last special to season 1. A series' page, and the episodes panel on the TV, list the specials after the seasons.
- Specials come after every season when you press Play: a series' page and its downloads start at the first regular episode, as its card does, and a special is only next up once every regular episode on disk is watched, or when you stopped partway into it. They used to come first.
- The app no longer crashes when the server goes away halfway through an answer, as when it restarts or the Wi-Fi drops. It says there was no answer, also on a Home that has nothing to show yet, which stayed empty, and Home fills by itself once the server is back.
- You can sign in at an address that redirects, such as `http://skoop.example.com` to `https://skoop.example.com`: the TV keeps the address that answered. A redirect to another host, or from https to http, is refused with a message that names it.
- An episode you have not started shows its runtime in Continue watching, without "left" after it. The subtitle looks are drawn on the same blue picture as the preview in Settings.
- The connect screen lists a Skoop server once, by its id, even while the network still announces it under its old name beside the new one.
- A TV signed out from the web app goes back to its connect screen once it next loads your library or progress, instead of showing errors for up to 15 minutes.
- The app no longer crashes on opening when the server takes a moment to answer, nor now and then when an episode is opened straight from the launcher on a busy TV.
