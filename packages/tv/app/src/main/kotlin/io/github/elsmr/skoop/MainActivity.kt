package io.github.elsmr.skoop

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntOffset
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.SurfaceDefaults
import com.google.android.gms.cast.tv.CastReceiverContext
import io.github.elsmr.skoop.net.Mismatch
import io.github.elsmr.skoop.net.partway
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.player.Picks
import io.github.elsmr.skoop.ui.Centered
import io.github.elsmr.skoop.ui.ConnectScreen
import io.github.elsmr.skoop.ui.Hero
import io.github.elsmr.skoop.ui.HeroZoom
import io.github.elsmr.skoop.ui.HomeScreen
import io.github.elsmr.skoop.ui.LocalDaemon
import io.github.elsmr.skoop.ui.Outdated
import io.github.elsmr.skoop.ui.Palette
import io.github.elsmr.skoop.ui.PlayerScreen
import io.github.elsmr.skoop.ui.SkoopTheme
import io.github.elsmr.skoop.ui.TitleScreen
import kotlinx.coroutines.launch

sealed interface Screen {
  data object Connect : Screen

  data object Home : Screen

  data class Outdated(val mismatch: Mismatch) : Screen

  data class Title(val imdbId: String) : Screen

  // `url` is set when the daemon cast this here: it plays as given, with the page's subtitle pick.
  data class Player(
    val imdbId: String,
    val key: String,
    val at: Double?,
    val url: String? = null,
    val subtitle: String? = null,
    val title: String? = null,
  ) : Screen
}

// How long the player takes to go black on the way out.
private const val VEIL = 250

private val Settle =
  spring(dampingRatio = 1f, stiffness = Spring.StiffnessLow, visibilityThreshold = IntOffset.VisibilityThreshold)

// The default easing run backwards, so a transition played in reverse retraces the same curve.
private val Rewind = Easing { 1f - FastOutSlowInEasing.transform(1f - it) }

private const val HOME = "home"

class MainActivity : ComponentActivity() {
  // A card in the home screen's Continue watching row, waiting to be opened once the UI is up.
  private val asked = mutableStateOf<Pair<String, String>?>(null)

  override fun onCreate(savedInstanceState: Bundle?) {
    val splash = installSplashScreen()
    super.onCreate(savedInstanceState)
    asked.value = WatchNext.target(intent)
    val app = application as Skoop
    val daemon = app.daemon
    val live = app.live
    // The system splash stays up until the wall has something to show, so
    // Home never paints empty; a daemon that does not answer lets it go anyway.
    val opened = SystemClock.uptimeMillis()
    splash.setKeepOnScreenCondition {
      daemon.signedIn &&
        live.rows.value == null &&
        live.error.value == null &&
        SystemClock.uptimeMillis() - opened < 4_000
    }
    val receiver = app.receiver
    setContent {
      SkoopTheme {
        CompositionLocalProvider(LocalDaemon provides daemon) {
          val stack = remember { mutableStateListOf<Screen>(if (daemon.signedIn) Screen.Home else Screen.Connect) }
          val top = stack.last()
          // Audio and subtitles picked by hand carry on through a title's episodes, until its player closes.
          var picks by remember { mutableStateOf("" to Picks()) }
          var hero by remember { mutableStateOf<Hero?>(null) }
          // Home is disposed while a title is open; this keeps its page, scroll and focus for the way back.
          val saved = rememberSaveableStateHolder()
          val rows by live.rows.collectAsStateWithLifecycle()
          val watch by live.watch.collectAsStateWithLifecycle()
          val signedOut by live.signedOut.collectAsStateWithLifecycle()
          val outdated by live.outdated.collectAsStateWithLifecycle()
          val lifecycle = LocalLifecycleOwner.current.lifecycle
          BackHandler(enabled = stack.size > 1) { stack.removeAt(stack.lastIndex) }
          // A screen leaves only if it is still on top: the player's end and a close
          // pressed in the same moment would otherwise pop twice and empty the stack.
          val leave = { screen: Screen -> if (stack.lastOrNull() == screen) stack.removeAt(stack.lastIndex) }
          val toConnect = {
            stack.clear()
            stack.add(Screen.Connect)
            saved.removeState(HOME)
            live.signedOut.value = false
            lifecycleScope.launch { WatchNext.sync(this@MainActivity, daemon, emptyList(), null) }
            Unit
          }
          // The stream runs while the app is on screen and a session exists; a 401 with nothing to refresh ends it.
          val session = top != Screen.Connect
          LaunchedEffect(session) { if (session) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { live.run() } }
          LaunchedEffect(signedOut) {
            if (signedOut) {
              daemon.forget()
              toConnect()
            }
          }
          // A server updated (or rolled back) since sign-in: nothing else is shown until the levels agree again.
          LaunchedEffect(outdated) {
            val m = outdated
            if (m != null) {
              stack.clear()
              stack.add(Screen.Outdated(m))
            } else if (stack.last() is Screen.Outdated) {
              stack.clear()
              stack.add(Screen.Home)
            }
          }
          // A cast from the phone: the player opens on top, or takes over the one already playing.
          LaunchedEffect(Unit) {
            receiver.onLoad = { l ->
              val screen = Screen.Player(l.imdbId, l.key, l.start, l.url, l.subtitle, l.title)
              if (stack.last() is Screen.Player) stack[stack.lastIndex] = screen else stack.add(screen)
            }
          }
          // Where things stand changes most while a film plays; ask again on the way back.
          LaunchedEffect(top) {
            if (top is Screen.Player) return@LaunchedEffect
            picks = "" to Picks()
            if (session) live.refreshWatch()
          }
          // The home screen's row follows the daemon's Continue watching.
          LaunchedEffect(rows, watch) {
            val known = rows ?: return@LaunchedEffect
            if (session) WatchNext.sync(this@MainActivity, daemon, known, watch)
          }
          val deep by asked
          LaunchedEffect(deep) {
            val (id, key) = deep ?: return@LaunchedEffect
            asked.value = null
            if (session) {
              val screen = Screen.Player(id, key, null)
              if (stack.last() is Screen.Player) stack[stack.lastIndex] = screen else stack.add(screen)
            }
          }
          Surface(
            Modifier.fillMaxSize(),
            colors = SurfaceDefaults.colors(containerColor = MaterialTheme.colorScheme.background),
          ) {
            Box {
              AnimatedContent(
                targetState = top,
                transitionSpec = {
                  // A title page rises in under the card's zoom, once the zoom has cleared the way.
                  // The picture is a SurfaceView, which no alpha reaches: cross-faded, it would stay
                  // at full strength under the page coming in. So the player turns to black under
                  // its veil first, and only then does anything fade in over it; going in, the page
                  // is gone before the player shows. Back from a title is the page's rise played in
                  // reverse; the card's zoom is not replayed. Motion is on springs; the fades that
                  // wait on something else keep a tween, as a spring cannot be delayed. A page's
                  // slide starts while its fade is still waiting, so only the spring's tail shows.
                  when {
                    targetState is Screen.Title && initialState == Screen.Home ->
                      (fadeIn(tween(350, delayMillis = 120)) + slideInVertically(Settle) { it / 24 }) togetherWith
                        fadeOut(tween(200))
                    targetState == Screen.Home && initialState is Screen.Title ->
                      fadeIn(tween(300, delayMillis = 150, easing = Rewind)) togetherWith
                        (fadeOut(spring(dampingRatio = 1f, stiffness = Spring.StiffnessMediumLow)) +
                          slideOutVertically(Settle) { it / 24 })
                    initialState is Screen.Player ->
                      fadeIn(tween(300, delayMillis = VEIL)) togetherWith ExitTransition.KeepUntilTransitionsFinished
                    targetState is Screen.Player ->
                      fadeIn(tween(300, delayMillis = 200)) togetherWith fadeOut(tween(200))
                    else ->
                      (fadeIn() + scaleIn(initialScale = 0.98f)) togetherWith
                        (fadeOut() + scaleOut(targetScale = 0.98f))
                  }
                },
                label = "screen",
              ) { screen ->
                when (screen) {
                  Screen.Connect ->
                    ConnectScreen(
                      daemon,
                      app.device,
                      onSignedIn = {
                        stack.clear()
                        stack.add(Screen.Home)
                      },
                    )
                  Screen.Home ->
                    saved.SaveableStateProvider(HOME) {
                      HomeScreen(
                        live,
                        app.device,
                        onOpen = { h ->
                          hero = h
                          stack.add(Screen.Title(h.imdbId))
                        },
                        onPlay = { id, key, title -> stack.add(Screen.Player(id, key, null, title = title)) },
                        onSignedOut = toConnect,
                      )
                    }
                  is Screen.Outdated ->
                    Centered(Modifier.fillMaxSize()) {
                      Outdated(screen.mismatch, stringResource(R.string.reload)) { live.reload() }
                    }
                  is Screen.Title ->
                    TitleScreen(
                      live,
                      imdbId = screen.imdbId,
                      onPlay = { key, at -> stack.add(Screen.Player(screen.imdbId, key, at)) },
                      onBack = { leave(screen) },
                    )
                  is Screen.Player -> {
                    val veil by
                      transition.animateFloat({ tween(VEIL) }, label = "veil") {
                        if (it == EnterExitState.PostExit) 1f else 0f
                      }
                    Box(
                      Modifier.drawWithContent {
                        drawContent()
                        drawRect(Palette.scrim, alpha = veil)
                      },
                    ) {
                      PlayerScreen(
                        daemon,
                        live,
                        receiver,
                        imdbId = screen.imdbId,
                        key = screen.key,
                        startAt = screen.at ?: watch?.partway(screen.imdbId, screen.key)?.position ?: 0.0,
                        title = rows?.firstOrNull { it.imdbId == screen.imdbId }?.title ?: screen.title ?: "",
                        url = screen.url,
                        subtitle = screen.subtitle,
                        onExit = { leave(screen) },
                        onPlay = { key, at -> stack[stack.lastIndex] = Screen.Player(screen.imdbId, key, at) },
                        picks = picks.takeIf { it.first == screen.imdbId }?.second ?: Picks(),
                        onPicks = { picks = screen.imdbId to it },
                      )
                    }
                  }
                }
              }
              hero?.let { HeroZoom(it) { hero = null } }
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
    WatchNext.target(intent)?.let { asked.value = it }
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
