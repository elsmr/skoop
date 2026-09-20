package dev.skoop.tv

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
import dev.skoop.tv.net.LibraryRow
import dev.skoop.tv.net.Outcome
import dev.skoop.tv.net.WatchState
import dev.skoop.tv.ui.ConnectScreen
import dev.skoop.tv.ui.HomeScreen
import dev.skoop.tv.ui.LocalDaemon
import dev.skoop.tv.ui.PlayerScreen
import dev.skoop.tv.ui.SkoopTheme
import dev.skoop.tv.ui.TitleScreen

sealed interface Screen {
  data object Connect : Screen
  data object Home : Screen
  data class Title(val imdbId: String) : Screen
  data class Player(val imdbId: String, val key: String, val at: Double?) : Screen
}

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val daemon = (application as Skoop).daemon
    setContent {
      SkoopTheme {
        CompositionLocalProvider(LocalDaemon provides daemon) {
          val stack = remember { mutableStateListOf<Screen>(if (daemon.signedIn) Screen.Home else Screen.Connect) }
          // What Home last loaded, so the title page paints at once and the
          // player knows where to resume; refreshed on the way back.
          var rows by remember { mutableStateOf<List<LibraryRow>>(emptyList()) }
          var watch by remember { mutableStateOf<WatchState?>(null) }
          val top = stack.last()
          BackHandler(enabled = stack.size > 1) { stack.removeAt(stack.lastIndex) }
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
                  onOpen = { id -> stack.add(Screen.Title(id)) },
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
                  imdbId = screen.imdbId,
                  key = screen.key,
                  startAt = screen.at ?: watch?.partway(screen.imdbId, screen.key)?.position ?: 0.0,
                  title = rows.firstOrNull { it.imdbId == screen.imdbId }?.title ?: "",
                  onExit = { stack.removeAt(stack.lastIndex) },
                  onNext = { next -> stack[stack.lastIndex] = Screen.Player(screen.imdbId, next, 0.0) },
                )
              }
            }
          }
        }
      }
    }
  }
}
