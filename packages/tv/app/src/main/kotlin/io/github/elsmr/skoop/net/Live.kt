package io.github.elsmr.skoop.net

import io.github.elsmr.skoop.wire.LibraryRow
import io.github.elsmr.skoop.wire.SearchHit
import io.github.elsmr.skoop.wire.Snapshot
import io.github.elsmr.skoop.wire.UserPrefs
import io.github.elsmr.skoop.wire.WatchState
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

// What every screen reads, kept current while the app is on screen: the
// library and the daemon's snapshot arrive on the push stream (App.tsx
// useLive), the person's watch state and preferences are fetched and
// refreshed on demand. Errors are values here; a 401 with the refresh token
// gone is the one that ends the session.
class Live(val daemon: Daemon) {
  val rows = MutableStateFlow<List<LibraryRow>?>(null)
  val snapshot = MutableStateFlow<Snapshot?>(null)
  val watch = MutableStateFlow<WatchState?>(null)
  val prefs = MutableStateFlow(UserPrefs())
  val error = MutableStateFlow<String?>(null)
  val signedOut = MutableStateFlow(false)
  val outdated = MutableStateFlow<Mismatch?>(null)
  // A viewer watches what is here; anyone else may add (core auth.ts: downloads:write from manager up).
  val canAdd = MutableStateFlow(false)
  val streams = MutableStateFlow(false)
  // Search's last catalogue answer and the term it answers. Kept here, not on the screen, so
  // the way back from a title finds the row it left, and the remote lands on it.
  val found = MutableStateFlow<Pair<String, List<SearchHit>>?>(null)
  private val reloads = MutableStateFlow(0)

  private fun <T> take(r: Outcome<T>, into: (T) -> Unit) {
    when (r) {
      is Outcome.Ok -> {
        error.value = null
        into(r.value)
      }
      is Outcome.Err -> if (r.status == 401 && !daemon.signedIn) signedOut.value = true else error.value = r.message
    }
  }

  suspend fun refreshWatch() = take(daemon.watch()) { watch.value = it }

  suspend fun refreshPrefs() = take(daemon.prefs()) { prefs.value = it }

  suspend fun setPrefs(patch: String) = take(daemon.setPrefs(patch)) { prefs.value = it }

  suspend fun load() = coroutineScope {
    launch { take(daemon.library()) { rows.value = it } }
    launch { refreshWatch() }
    launch { refreshPrefs() }
    launch { take(daemon.status()) { snapshot.value = it } }
    launch { (daemon.health() as? Outcome.Ok)?.let { outdated.value = mismatch(it.value) } }
    launch { (daemon.whoami() as? Outcome.Ok)?.let { canAdd.value = it.value.role != "viewer" } }
    launch { (daemon.playbackSetting() as? Outcome.Ok)?.let { streams.value = it.value.streamWhileDownloading } }
  }

  // Loads, then stays on the stream; a reconnect reloads what pushes may have missed, and so does
  // the first connection when the server was not there for the load.
  // A reload starts both over, for a stream that went quiet without dropping.
  suspend fun run() = reloads.collectLatest {
    coroutineScope {
      load()
      var opened = false
      daemon.events(
        onLibrary = { rows.value = it },
        onStatus = { snapshot.value = it },
        onOpen = {
          if (opened || rows.value == null || error.value != null) launch { load() }
          opened = true
        },
      )
    }
  }

  fun reload() = reloads.update { it + 1 }
}
