package io.github.elsmr.skoop

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.SurfaceDefaults
import com.google.android.gms.cast.tv.CastReceiverContext
import io.github.elsmr.skoop.net.LibraryRow
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.WatchState
import io.github.elsmr.skoop.ui.ConnectScreen
import io.github.elsmr.skoop.ui.HomeScreen
import io.github.elsmr.skoop.ui.LocalDaemon
import io.github.elsmr.skoop.ui.PlayerScreen
import io.github.elsmr.skoop.ui.SkoopTheme
import io.github.elsmr.skoop.ui.TitleScreen

sealed interface Screen {
  data object Connect : Screen
  data object Home : Screen
  data class Title(val imdbId: String) : Screen
  // `url` is set when the daemon cast this here: it plays as given, with the page's subtitle pick.
  data class Player(val imdbId: String, val key: String, val at: Double?, val url: String? = null, val subtitle: String? = null, val title: String? = null) : Screen
}

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val daemon = (application as Skoop).daemon
    val receiver = (application as Skoop).receiver
    setContent {
      SkoopTheme {
        CompositionLocalProvider(LocalDaemon provides daemon) {
          val stack = remember { mutableStateListOf<Screen>(if (daemon.signedIn) Screen.Home else Screen.Connect) }
          // What Home last loaded, so the title page paints at once and the
          // player knows where to resume; refreshed on the way back.
          var rows by remember { mutableStateOf<List<LibraryRow>>(emptyList()) }
          var watch by remember { mutableStateOf<WatchState?>(null) }
          var opened by remember { mutableStateOf<String?>(null) }
          val top = stack.last()
          BackHandler(enabled = stack.size > 1) { stack.removeAt(stack.lastIndex) }
          // A cast from the phone: the player opens on top, or takes over the one already playing.
          LaunchedEffect(Unit) {
            receiver.onLoad = { l ->
              val screen = Screen.Player(l.imdbId, l.key, l.start, l.url, l.subtitle, l.title)
              if (stack.last() is Screen.Player) stack[stack.lastIndex] = screen else stack.add(screen)
            }
          }
          LaunchedEffect(top) {
            if (top !is Screen.Player) when (val w = daemon.watch()) {
              is Outcome.Ok -> watch = w.value
              is Outcome.Err -> {}
            }
          }
          Surface(Modifier.fillMaxSize(), colors = SurfaceDefaults.colors(containerColor = MaterialTheme.colorScheme.background)) {
            AnimatedContent(
              targetState = top,
              transitionSpec = { (fadeIn() + scaleIn(initialScale = 0.98f)) togetherWith (fadeOut() + scaleOut(targetScale = 0.98f)) },
              label = "screen",
            ) { screen ->
              when (screen) {
                Screen.Connect -> ConnectScreen(daemon, onSignedIn = { stack.clear(); stack.add(Screen.Home) })
                Screen.Home -> HomeScreen(
                  daemon,
                  known = rows,
                  knownWatch = watch,
                  focus = opened,
                  onOpen = { id -> opened = id; stack.add(Screen.Title(id)) },
                  onLoaded = { r, w -> rows = r; watch = w },
                  onSignedOut = { daemon.forget(); stack.clear(); stack.add(Screen.Connect) },
                )
                is Screen.Title -> TitleScreen(
                  daemon,
                  row = rows.firstOrNull { it.imdbId == screen.imdbId },
                  imdbId = screen.imdbId,
                  watch = watch,
                  onPlay = { key, at -> stack.add(Screen.Player(screen.imdbId, key, at)) },
                  onBack = { stack.removeAt(stack.lastIndex) },
                )
                is Screen.Player -> PlayerScreen(
                  daemon,
                  receiver,
                  imdbId = screen.imdbId,
                  key = screen.key,
                  startAt = screen.at ?: watch?.partway(screen.imdbId, screen.key)?.position ?: 0.0,
                  title = rows.firstOrNull { it.imdbId == screen.imdbId }?.title ?: screen.title ?: "",
                  url = screen.url,
                  subtitle = screen.subtitle,
                  onExit = { stack.removeAt(stack.lastIndex) },
                  onNext = { next -> stack[stack.lastIndex] = Screen.Player(screen.imdbId, next, 0.0) },
                )
              }
            }
          }
        }
      }
    }
    CastReceiverContext.getInstance().mediaManager.onNewIntent(intent)
  }

  // A sender that loads while launching hands the LOAD over in the intent.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    CastReceiverContext.getInstance().mediaManager.onNewIntent(intent)
  }

  // The Cast session lives while the app is on screen; the stack tears it down when the screensaver takes over.
  override fun onStart() {
    super.onStart()
    CastReceiverContext.getInstance().start()
  }

  override fun onStop() {
    CastReceiverContext.getInstance().stop()
    super.onStop()
  }
}
