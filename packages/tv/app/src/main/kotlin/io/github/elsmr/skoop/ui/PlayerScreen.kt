package io.github.elsmr.skoop.ui

import android.view.KeyEvent
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.nativeKeyCode
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.compose.PlayerSurface
import androidx.media3.ui.compose.SURFACE_TYPE_SURFACE_VIEW
import androidx.media3.ui.compose.SURFACE_TYPE_TEXTURE_VIEW
import androidx.media3.ui.compose.modifiers.resizeWithContentScale
import androidx.media3.ui.compose.state.rememberPresentationState
import androidx.compose.ui.layout.ContentScale
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.cast.Controls
import io.github.elsmr.skoop.cast.MediaStatus
import io.github.elsmr.skoop.cast.Receiver
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.MediaFile
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.Skip
import io.github.elsmr.skoop.net.SubtitleTrack
import io.github.elsmr.skoop.net.iso3
import io.github.elsmr.skoop.net.language
import io.github.elsmr.skoop.player.Caps
import io.github.elsmr.skoop.player.Cue
import io.github.elsmr.skoop.player.DEFAULT_SUBTITLES
import io.github.elsmr.skoop.player.DEFAULT_SUBTITLES_HDR
import io.github.elsmr.skoop.player.PGS
import io.github.elsmr.skoop.player.SubtitleOverlay
import io.github.elsmr.skoop.player.parseSup
import io.github.elsmr.skoop.player.parseVtt
import io.github.elsmr.skoop.player.probeCaps
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// How the file reaches the player: as it is, or remuxed by the daemon into
// HLS (video copied; audio to AAC when the box cannot decode it).
sealed interface Source {
  data object Direct : Source
  data class Hls(val audio: Int?, val aac: Boolean) : Source
}

fun introAt(skips: List<Skip>, t: Double) = skips.firstOrNull { it.kind == "intro" && it.end != null && t >= it.start && t < it.end - 1 }
fun creditsAt(skips: List<Skip>, t: Double) = skips.firstOrNull { it.kind == "credits" && t >= it.start && (it.end == null || t < it.end) }

private const val IDLE_MS = 3_000L
private const val STEP = 10.0
// An embedded track is fetched in windows as playback approaches them.
private const val WINDOW = 600

// Player.tsx for a remote: the picture under our own chrome — a top gradient
// with the title, a bottom one with scrubber and controls, both gone after a
// few idle seconds while playing — subtitles drawn by the app, Skip intro and
// Next up from the daemon's skips, progress reported every ten seconds. Cast
// here (`url`), the daemon's URL and subtitle pick stand in for the app's own
// choices; either way the daemon hears what plays, so a phone can take over.
@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(daemon: Daemon, receiver: Receiver, imdbId: String, key: String, startAt: Double, title: String, onExit: () -> Unit, onNext: ((String) -> Unit)? = null, url: String? = null, subtitle: String? = null) {
  val context = LocalContext.current
  val view = LocalView.current
  val scope = rememberCoroutineScope()
  val caps = remember { probeCaps(context) }

  var file by remember { mutableStateOf<MediaFile?>(null) }
  var nextKey by remember { mutableStateOf<String?>(null) }
  var source by remember { mutableStateOf<Source?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var position by remember { mutableStateOf(startAt) }
  var duration by remember { mutableStateOf(0.0) }
  var paused by remember { mutableStateOf(false) }
  var buffering by remember { mutableStateOf(true) }
  var shown by remember { mutableStateOf(true) }
  var lastInput by remember { mutableStateOf(System.currentTimeMillis()) }
  var scrub by remember { mutableStateOf<Double?>(null) }
  var menu by remember { mutableStateOf<String?>(null) }
  var audioIdx by remember { mutableStateOf<Int?>(null) }
  var subId by remember { mutableStateOf<String?>(null) }
  var cues by remember { mutableStateOf<List<Cue>>(emptyList()) }
  var windows by remember { mutableStateOf<Set<Int>>(emptySet()) }
  var skippedIntro by remember { mutableStateOf(false) }
  var preparing by remember { mutableStateOf(false) }
  var nextCancelled by remember { mutableStateOf(false) }
  // The cast URL is played as given once; anything the viewer changes here is built by the app.
  var given by remember { mutableStateOf(url) }
  val haze = remember { HazeState() }
  val scrubber = remember { FocusRequester() }

  val player = remember {
    val selector = DefaultTrackSelector(context).apply { parameters = buildUponParameters().setTunnelingEnabled(true).build() }
    val renderers = DefaultRenderersFactory(context).setEnableDecoderFallback(true)
    // Every request to the daemon carries the current bearer; the token is kept fresh below.
    val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true)
    val signed = ResolvingDataSource.Factory(http) { spec ->
      val token = daemon.bearerNow()
      if (token != null) spec.withAdditionalHeaders(mapOf("Authorization" to "Bearer $token")) else spec
    }
    ExoPlayer.Builder(context, renderers)
      .setTrackSelector(selector)
      .setMediaSourceFactory(DefaultMediaSourceFactory(signed))
      .setAudioAttributes(AudioAttributes.DEFAULT, true)
      .setHandleAudioBecomingNoisy(true)
      .build()
  }

  val wake = { lastInput = System.currentTimeMillis(); shown = true }
  val status = {
    MediaStatus(
      state = when { error != null -> "IDLE"; buffering -> "BUFFERING"; paused -> "PAUSED"; else -> "PLAYING" },
      currentTime = position,
      duration = duration.takeIf { it > 0 },
      contentId = player.currentMediaItem?.localConfiguration?.uri?.toString() ?: url ?: daemon.url("/media/$imdbId/$key/file"),
    )
  }
  val seekTo = { t: Double ->
    val clamped = t.coerceIn(0.0, if (duration > 0) duration else t)
    player.seekTo((clamped * 1000).toLong())
    position = clamped
    receiver.report(status())
  }
  val toggle = { if (player.isPlaying) player.pause() else player.play(); wake() }
  val controls = remember {
    // Inside the object the names above would resolve to its own members.
    val jump = seekTo
    val now = status
    object : Controls {
      override fun play() { player.play(); wake() }
      override fun pause() { player.pause(); wake() }
      override fun seekTo(seconds: Double) { jump(seconds); wake() }
      override fun stop() = onExit()
      override fun subtitles(id: String?) { subId = id }
      override fun status() = now()
    }
  }
  DisposableEffect(Unit) {
    receiver.attach(controls)
    onDispose { receiver.detach(controls) }
  }

  val notInLibrary = stringResource(R.string.file_not_in_library)
  val cannotDecode = stringResource(R.string.cannot_decode_video)
  // The file: what it holds decides how it is played.
  LaunchedEffect(imdbId, key) {
    when (val r = daemon.files(imdbId)) {
      is Outcome.Ok -> {
        val f = r.value.firstOrNull { it.key == key }
        if (f == null) { error = notInLibrary; return@LaunchedEffect }
        file = f
        nextKey = r.value.map { it.key }.filter { it > key && it != "movie" }.minOrNull()
        val video = f.video?.codec
        val cast = url?.let(android.net.Uri::parse)
        val audio = cast?.getQueryParameter("audio")?.toIntOrNull()?.let { i -> f.audio.firstOrNull { it.index == i } } ?: f.audio.firstOrNull { it.default } ?: f.audio.firstOrNull()
        source = when {
          cast != null -> if ("/hls/" in cast.path.orEmpty()) Source.Hls(audio = audio?.index, aac = cast.getQueryParameter("aac") != null) else Source.Direct
          video != null && video !in caps.video -> { error = cannotDecode.format(video); null }
          audio != null && audio.codec !in caps.audio -> Source.Hls(audio = null, aac = true)
          else -> Source.Direct
        }
        audioIdx = audio?.index
        // useSubtitles.ts: the first non-forced track in the viewer's languages is on from the start.
        val locales = context.resources.configuration.locales
        subId = if (cast != null) subtitle else (0 until locales.size()).map { iso3(locales[it].toLanguageTag()) }.firstNotNullOfOrNull { w -> f.subtitles.firstOrNull { !it.forced && it.lang?.let(::iso3) == w } }?.id
      }
      is Outcome.Err -> error = r.message
    }
  }

  // Load whatever `source` says, from where playback stands. The remux needs
  // the file's keyframe index; a file without one is indexed first, as the
  // web player does, and the daemon is asked again until it reads `indexed`.
  LaunchedEffect(source) {
    var f = file ?: return@LaunchedEffect
    val s = source ?: return@LaunchedEffect
    if (s is Source.Hls && !f.indexed) {
      preparing = true
      daemon.index(imdbId, key)
      while (!f.indexed) {
        delay(3000)
        when (val r = daemon.files(imdbId)) {
          is Outcome.Ok -> r.value.firstOrNull { it.key == key }?.let { f = it; file = it }
          is Outcome.Err -> { error = r.message; preparing = false; return@LaunchedEffect }
        }
      }
      preparing = false
    }
    val at = position
    val once = given
    given = null
    val item = when {
      once != null -> MediaItem.Builder().setUri(once).setMimeType(if (s is Source.Hls) MimeTypes.APPLICATION_M3U8 else null).build()
      s !is Source.Hls -> MediaItem.fromUri(daemon.url("/media/$imdbId/$key/file"))
      else -> {
        val q = listOfNotNull(s.audio?.let { "audio=$it" }, if (s.aac) "aac" else null, "notext").joinToString("&")
        MediaItem.Builder().setUri(daemon.url("/media/$imdbId/$key/hls/master.m3u8?$q")).setMimeType(MimeTypes.APPLICATION_M3U8).build()
      }
    }
    player.setMediaItem(item, (at * 1000).toLong())
    player.prepare()
    player.playWhenReady = true
    f.duration?.let { duration = it }
  }

  DisposableEffect(player) {
    val listener = object : Player.Listener {
      override fun onPlaybackStateChanged(state: Int) {
        buffering = state == Player.STATE_BUFFERING
        if (state == Player.STATE_ENDED) {
          receiver.report(status().copy(state = "IDLE", idleReason = "FINISHED"))
          scope.launch { daemon.markWatched(imdbId, key) }
          val n = nextKey
          if (n != null && onNext != null && !nextCancelled) onNext(n) else onExit()
        } else receiver.report(status())
      }
      override fun onIsPlayingChanged(isPlaying: Boolean) { paused = !isPlaying && player.playbackState != Player.STATE_BUFFERING; receiver.report(status()) }
      override fun onPlayerError(e: PlaybackException) {
        // The box disowned a codec it claimed: the remux gets one more try before giving up.
        val decoder = e.errorCode in setOf(
          PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
          PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
          PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
          PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
          PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
        )
        if (source == Source.Direct && decoder) { position = player.currentPosition / 1000.0; source = Source.Hls(audioIdx, aac = true) }
        else {
          error = e.errorCodeName.removePrefix("ERROR_CODE_").lowercase().replace('_', ' ')
          receiver.error(e.errorCodeName, e.message ?: "")
          receiver.report(status().copy(state = "IDLE", idleReason = "ERROR"))
        }
      }
    }
    player.addListener(listener)
    view.keepScreenOn = true
    onDispose {
      view.keepScreenOn = false
      player.removeListener(listener)
      player.release()
    }
  }

  // Position, idle timer, subtitle windows and the token: one clock.
  LaunchedEffect(player) {
    var tick = -1
    var fresh = 0L
    while (true) {
      if (player.playbackState != Player.STATE_IDLE && scrub == null) position = player.currentPosition / 1000.0
      if (player.duration > 0) duration = player.duration / 1000.0
      if (shown && !paused && menu == null && System.currentTimeMillis() - lastInput > IDLE_MS) shown = false
      val t = (position / 10).toInt()
      if (t != tick && !paused && player.isPlaying) { tick = t; report(daemon, imdbId, key, file, position, duration) }
      if (System.currentTimeMillis() - fresh > 300_000) { fresh = System.currentTimeMillis(); daemon.keepFresh() }
      delay(250)
    }
  }
  LaunchedEffect(paused) { if (paused && position > 0) report(daemon, imdbId, key, file, position, duration) }
  DisposableEffect(Unit) {
    onDispose {
      val f = file
      val at = position
      // Closing mid-episode is the position that matters most; the screen's own
      // scope is cancelled in this same pass, so the request outlives it on its own.
      if (at > 0) CoroutineScope(Dispatchers.IO).launch { if (f != null && creditsAt(f.skips, at) != null) daemon.markWatched(imdbId, key) else daemon.report(imdbId, key, at, duration.takeIf { it > 0 }) }
    }
  }

  // Subtitles: the track's cues, fetched whole for a sidecar and in windows for an embedded one.
  val track = file?.subtitles?.firstOrNull { it.id == subId }
  LaunchedEffect(track?.id) { cues = emptyList(); windows = emptySet() }
  LaunchedEffect(track?.id, (position / WINDOW).toInt(), (position % WINDOW > WINDOW * 0.75)) {
    val tr = track ?: return@LaunchedEffect
    val wanted = if (tr.source == "embedded") listOfNotNull((position / WINDOW).toInt(), ((position / WINDOW).toInt() + 1).takeIf { position % WINDOW > WINDOW * 0.75 }) else listOf(0)
    for (n in wanted) {
      if (n in windows) continue
      windows = windows + n
      val path = "/media/$imdbId/$key/subs/${tr.id}" + if (tr.source == "embedded") "?from=${n * WINDOW}&to=${(n + 1) * WINDOW}" else ""
      when (val r = daemon.bytes(path)) {
        is Outcome.Ok -> {
          val list = if (tr.codec == PGS) parseSup(r.value) else parseVtt(r.value.decodeToString())
          val seen = cues.map { it.start to it.end }.toSet()
          if (track?.id == tr.id) cues = cues + list.filter { it.end > it.start && (it.start to it.end) !in seen }
        }
        is Outcome.Err -> windows = windows - n
      }
    }
  }
  // Cues are timed against the file; the remux adds `offset`, and the track's own timing shifts it.
  val cueTime = position - (if (source is Source.Hls) (file?.offset ?: 0.0) else 0.0) - (track?.timing?.offset ?: 0.0)
  val active = remember(cues, cueTime.toInt() * 10 + ((cueTime * 10) % 10).toInt()) { cues.filter { it.start <= cueTime && cueTime < it.end } }
  val hdr = file?.video?.hdr != null && caps.hdr
  val subStyle = if (hdr) DEFAULT_SUBTITLES_HDR else DEFAULT_SUBTITLES

  val f = file
  val intro = f?.let { introAt(it.skips, position) }?.takeIf { !skippedIntro }
  val credits = f?.let { creditsAt(it.skips, position) }

  // Key events reach the handler below only through a focused descendant, so the
  // bar stays composed while hidden and a closing menu hands focus back.
  val bar by animateFloatAsState(if (shown || paused) 1f else 0f, label = "bar")
  Box(
    Modifier
      .fillMaxSize()
      .background(Color.Black)
      .onPreviewKeyEvent { e ->
        if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
        val code = e.nativeKeyEvent.keyCode
        val media = when (code) {
          KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> { toggle(); true }
          KeyEvent.KEYCODE_MEDIA_PLAY -> { player.play(); wake(); true }
          KeyEvent.KEYCODE_MEDIA_PAUSE -> { player.pause(); wake(); true }
          KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> { seekTo(position + 30); wake(); true }
          KeyEvent.KEYCODE_MEDIA_REWIND -> { seekTo(position - 30); wake(); true }
          KeyEvent.KEYCODE_MEDIA_STOP -> { onExit(); true }
          else -> false
        }
        if (media) return@onPreviewKeyEvent true
        if (menu != null) {
          if (e.key == Key.Back || e.key == Key.Escape) { menu = null; wake(); return@onPreviewKeyEvent true }
          wake(); return@onPreviewKeyEvent false
        }
        when (e.key) {
          Key.Back, Key.Escape -> { if (shown && !paused) { shown = false } else onExit(); true }
          else -> {
            // While the chrome is hidden the whole remote drives the film; shown, the focused control does.
            if (!shown) {
              when (e.key) {
                Key.DirectionLeft -> { seekTo(position - STEP); wake(); true }
                Key.DirectionRight -> { seekTo(position + STEP); wake(); true }
                Key.DirectionCenter, Key.Enter -> { toggle(); true }
                else -> { wake(); true }
              }
            } else { wake(); false }
          }
        }
      },
  ) {
    // PlayerSurface itself takes whatever size it is given; the video's own
    // ratio letterboxes it, as <video> does in the browser.
    // Glass blurs what Compose draws: a SurfaceView is a hole in that, a
    // TextureView is not. An HDR picture keeps the SurfaceView (tunneling, the
    // display's HDR path) and its chrome is tinted, not frosted.
    val presentation = rememberPresentationState(player)
    Box(Modifier.fillMaxSize().hazeSource(haze), contentAlignment = Alignment.Center) {
      PlayerSurface(player, surfaceType = if (hdr) SURFACE_TYPE_SURFACE_VIEW else SURFACE_TYPE_TEXTURE_VIEW, modifier = Modifier.resizeWithContentScale(ContentScale.Fit, presentation.videoSizeDp))
      if (presentation.coverSurface) Box(Modifier.matchParentSize().background(Color.Black))
    }

    SubtitleOverlay(active, subStyle, raised = shown || paused)

    if ((buffering || preparing) && error == null) Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
      Spinner()
      if (preparing) { Spacer(Modifier.height(12.dp)); Text(stringResource(R.string.preparing_for_playback), style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.7f)) }
    }
    if (error != null) Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
      Text(stringResource(R.string.cannot_play_this), style = MaterialTheme.typography.titleLarge, color = Color.White)
      Spacer(Modifier.height(6.dp))
      Text(error!!, style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.7f))
      Spacer(Modifier.height(16.dp))
      SkoopButton("Back", onClick = onExit, primary = false, modifier = Modifier.focusRequester(scrubber))
    }

    // Paused: the web's big glass play button, drawn only — CENTER is the button on a remote.
    if (paused && !buffering && !preparing && error == null) {
      Box(Modifier.align(Alignment.Center).size(80.dp).clip(CircleShape).glass(haze, Color.Black.copy(alpha = 0.4f), 10.dp).border(1.dp, Color.White.copy(alpha = 0.1f), CircleShape), contentAlignment = Alignment.Center) {
        Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(40.dp))
      }
    }

    // Top: title, from-black/70 to transparent.
    AnimatedVisibility(shown || paused, enter = fadeIn() + slideInVertically { -it / 4 }, exit = fadeOut() + slideOutVertically { -it / 4 }, modifier = Modifier.align(Alignment.TopStart)) {
      Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(0f to Color.Black.copy(alpha = 0.7f), 1f to Color.Transparent)).padding(start = PageX, end = PageX, top = 20.dp, bottom = 48.dp), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
          Text(title, style = MaterialTheme.typography.titleLarge, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
          if (key != "movie") Text(key, style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.7f))
        }
        Text(stringResource(R.string.back_to_close), style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.5f), modifier = Modifier.padding(top = 4.dp))
      }
    }

    // Skip intro / Next up sit above the bar, bottom right, in glass.
    if (intro != null && error == null) {
      GlassChip(stringResource(R.string.skip_intro), SkipIcon, haze, onClick = { seekTo(intro.end!!); skippedIntro = true }, modifier = Modifier.align(Alignment.BottomEnd).padding(end = PageX, bottom = if (shown || paused) 96.dp else 40.dp))
    }
    if (credits != null && nextKey != null && onNext != null && !nextCancelled && error == null) {
      val secs = if (credits.confirmed) ((credits.end ?: duration) - position).toInt().coerceIn(0, 30) else null
      NextUp(nextKey!!, secs, paused, haze, onPlay = { onNext(nextKey!!) }, onCancel = { nextCancelled = true }, modifier = Modifier.align(Alignment.BottomEnd).padding(end = PageX, bottom = if (shown || paused) 96.dp else 40.dp))
    }

    // Bottom: scrubber and controls, from-black/80 to transparent.
    Column(Modifier.align(Alignment.BottomStart).graphicsLayer { alpha = bar; translationY = size.height / 4 * (1 - bar) }) {
      Column(Modifier.fillMaxWidth().background(Brush.verticalGradient(0f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.8f))).padding(start = PageX, end = PageX, top = 48.dp, bottom = 14.dp)) {
        Scrubber(
          position = scrub ?: position,
          duration = duration,
          scrubbing = scrub != null,
          sheetFor = f?.trickplay?.let { tp -> { at: Double -> Triple(daemon.url("/media/$imdbId/$key/trickplay/${(at / tp.interval).toInt() / (tp.cols * tp.rows)}"), tp, (at / tp.interval).toInt() % (tp.cols * tp.rows)) } },
          daemon = daemon,
          onStep = { d -> val base = scrub ?: position; scrub = (base + d).coerceIn(0.0, duration.coerceAtLeast(0.0)); wake() },
          onCommit = { scrub?.let { seekTo(it) }; scrub = null },
          onToggle = toggle,
          modifier = Modifier.focusRequester(scrubber),
        )
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
          IconChip(if (paused) Icons.Filled.PlayArrow else PauseIcon, stringResource(if (paused) R.string.play else R.string.pause), onClick = toggle)
          Spacer(Modifier.width(10.dp))
          Text("${clock(scrub ?: position)}", style = MaterialTheme.typography.labelMedium.copy(fontFamily = FontFamily.Default), color = Color.White.copy(alpha = 0.85f))
          Text("  /  ${clock(duration)}", style = MaterialTheme.typography.labelMedium, color = Color.White.copy(alpha = 0.5f))
          Spacer(Modifier.weight(1f))
          if ((f?.audio?.size ?: 0) > 1) TextChip("Audio · " + (f!!.audio.firstOrNull { it.index == audioIdx }?.let { it.lang?.let(::language) ?: it.codec } ?: ""), selected = menu == "audio", onClick = { menu = if (menu == "audio") null else "audio"; wake() })
          if (!f?.subtitles.isNullOrEmpty()) { Spacer(Modifier.width(6.dp)); TextChip(stringResource(R.string.subtitles) + " · " + (track?.label ?: stringResource(R.string.off)), selected = menu == "subs", onClick = { menu = if (menu == "subs") null else "subs"; wake() }) }
        }
      }
    }

    // Menus: a glass card above the controls, the current pick marked.
    if (menu != null && f != null) {
      val items: List<Pair<String, () -> Unit>> = if (menu == "audio") f.audio.map { a ->
        (listOfNotNull(a.lang?.let(::language), a.codec.uppercase(), a.channels?.let { "${it}ch" }, a.title).joinToString(" · ")) to {
          audioIdx = a.index
          position = player.currentPosition / 1000.0
          // Direct play switches in the player — the extractor lists audio tracks in the
          // file's order, as ffprobe does; the remux is told which track to carry.
          source = when (val s = source) {
            is Source.Hls -> s.copy(audio = a.index)
            else -> {
              val group = player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }.getOrNull(f.audio.indexOf(a))?.mediaTrackGroup
              if (group != null) player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setOverrideForType(TrackSelectionOverride(group, 0)).build()
              s
            }
          }
          menu = null
        }
      } else listOf(stringResource(R.string.off) to { subId = null; menu = null }) + f.subtitles.map { t -> t.label to { subId = t.id; menu = null } }
      val current = if (menu == "audio") f.audio.indexOfFirst { it.index == audioIdx } else (if (subId == null) 0 else f.subtitles.indexOfFirst { it.id == subId } + 1)
      Menu(items, current, haze, Modifier.align(Alignment.BottomEnd).padding(end = PageX, bottom = 72.dp))
    }
  }

  LaunchedEffect(error, file, menu) { if (file != null && menu == null) runCatching { scrubber.requestFocus() } }
}

private suspend fun report(daemon: Daemon, imdbId: String, key: String, file: MediaFile?, position: Double, duration: Double) {
  if (file != null && creditsAt(file.skips, position) != null) daemon.markWatched(imdbId, key)
  else daemon.report(imdbId, key, position, duration.takeIf { it > 0 })
}

// index.css .slider: a 4px track that grows to 6px with a 14px thumb when focused;
// white fill on white/30. The focused scrubber takes LEFT/RIGHT as ±10 s steps that
// commit when the key rests, CENTER as play/pause.
@Composable
private fun Scrubber(
  position: Double, duration: Double, scrubbing: Boolean,
  sheetFor: ((Double) -> Triple<String, io.github.elsmr.skoop.net.Trickplay, Int>)?, daemon: Daemon,
  onStep: (Double) -> Unit, onCommit: () -> Unit, onToggle: () -> Unit, modifier: Modifier = Modifier,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val track by animateFloatAsState(if (focused) 6f else 4f, label = "track")
  val thumb by animateFloatAsState(if (focused) 1f else 0f, label = "thumb")
  var commitAt by remember { mutableStateOf(0L) }
  LaunchedEffect(scrubbing, commitAt) { if (scrubbing) { delay(600); onCommit() } }
  val frac = if (duration > 0) (position / duration).toFloat().coerceIn(0f, 1f) else 0f
  BoxWithConstraints(
    modifier
      .fillMaxWidth()
      .height(28.dp)
      .focusable(interactionSource = interaction)
      .onPreviewKeyEvent { e ->
        if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
        when (e.key) {
          Key.DirectionLeft -> { onStep(-STEP); commitAt = System.currentTimeMillis(); true }
          Key.DirectionRight -> { onStep(STEP); commitAt = System.currentTimeMillis(); true }
          Key.DirectionCenter, Key.Enter -> { if (scrubbing) onCommit() else onToggle(); true }
          else -> false
        }
      },
  ) {
    val x = maxWidth * frac
    Box(Modifier.align(Alignment.CenterStart).fillMaxWidth().height(track.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.3f))) {
      Box(Modifier.fillMaxWidth(frac).fillMaxHeight().background(Color.White))
    }
    Box(Modifier.align(Alignment.CenterStart).offset(x = x - 7.dp).size(14.dp).scale(thumb).clip(CircleShape).background(Color.White))
    // The sheet cell is taller than this 28 dp box; unbounded, it keeps its shape and hangs above the track.
    if (scrubbing && sheetFor != null) Preview(sheetFor(position), daemon, Modifier.align(Alignment.BottomStart).offset(x = x - 80.dp, y = (-24).dp).wrapContentHeight(Alignment.Bottom, unbounded = true))
  }
}

// Preview.tsx: the cell of the trickplay sheet under the thumb, with the clock beneath.
@Composable
private fun Preview(cell: Triple<String, io.github.elsmr.skoop.net.Trickplay, Int>, daemon: Daemon, modifier: Modifier = Modifier) {
  val (url, tp, idx) = cell
  var sheet by remember(url) { mutableStateOf<android.graphics.Bitmap?>(null) }
  LaunchedEffect(url) {
    val r = daemon.bytes(url.removePrefix(daemon.base ?: ""))
    if (r is Outcome.Ok) sheet = android.graphics.BitmapFactory.decodeByteArray(r.value, 0, r.value.size)
  }
  val s = sheet ?: return
  val cw = s.width / tp.cols; val ch = s.height / tp.rows
  Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
    androidx.compose.foundation.Canvas(Modifier.size(160.dp, (160 * ch / cw.toFloat()).dp).clip(MaterialTheme.shapes.extraSmall).border(1.dp, Color.White.copy(alpha = 0.3f), MaterialTheme.shapes.extraSmall)) {
      drawImage(s.asImageBitmap(), srcOffset = IntOffset((idx % tp.cols) * cw, (idx / tp.cols) * ch), srcSize = IntSize(cw, ch), dstSize = IntSize(size.width.toInt(), size.height.toInt()))
    }
  }
}

// Icons the core set lacks (lucide's pause and skip-forward, 24-unit grid).
private val PauseIcon = androidx.compose.ui.graphics.vector.ImageVector.Builder("pause", 24.dp, 24.dp, 24f, 24f).apply {
  addPath(androidx.compose.ui.graphics.vector.PathParser().parsePathString("M6 4h4v16H6zM14 4h4v16h-4z").toNodes(), fill = androidx.compose.ui.graphics.SolidColor(Color.White))
}.build()
private val SkipIcon = androidx.compose.ui.graphics.vector.ImageVector.Builder("skip", 24.dp, 24.dp, 24f, 24f).apply {
  addPath(androidx.compose.ui.graphics.vector.PathParser().parsePathString("M5 4l10 8-10 8zM17 4h2v16h-2z").toNodes(), fill = androidx.compose.ui.graphics.SolidColor(Color.White))
}.build()

@Composable
private fun Spinner(modifier: Modifier = Modifier) {
  val t = androidx.compose.animation.core.rememberInfiniteTransition(label = "spin")
  val a by t.animateFloat(initialValue = 0f, targetValue = 360f, animationSpec = androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween<Float>(900, easing = androidx.compose.animation.core.LinearEasing)), label = "a")
  Box(modifier.size(40.dp).graphicsLayer { rotationZ = a }.border(3.dp, Brush.sweepGradient(listOf(Color.Transparent, Color.White.copy(alpha = 0.8f))), CircleShape))
}

// The web's `controls` buttons: ghost white/70, white on a white/10 surface when
// focused, with the player's 2px white/60 ring.
private val Ring = Border(BorderStroke(2.dp, Color.White.copy(alpha = 0.6f)), shape = CircleShape)
@Composable
private fun IconChip(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(CircleShape),
    colors = ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color.White.copy(alpha = 0.1f), contentColor = Color.White.copy(alpha = 0.7f), focusedContentColor = Color.White),
    border = ClickableSurfaceDefaults.border(focusedBorder = Ring),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.08f),
    modifier = modifier,
  ) { Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { Icon(icon, contentDescription = label, modifier = Modifier.size(20.dp)) } }
}

@Composable
private fun TextChip(label: String, selected: Boolean, onClick: () -> Unit) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors = ClickableSurfaceDefaults.colors(containerColor = if (selected) Color.White.copy(alpha = 0.1f) else Color.Transparent, focusedContainerColor = Color.White.copy(alpha = 0.1f), contentColor = Color.White.copy(alpha = 0.7f), focusedContentColor = Color.White),
    border = ClickableSurfaceDefaults.border(focusedBorder = Ring.copy(shape = MaterialTheme.shapes.small)),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
  ) { Text(label, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)) }
}

// button.tsx variant="glass": border-white/10 bg-black/40 glass-sm, black/65 when hovered.
@Composable
private fun GlassChip(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, haze: HazeState, onClick: () -> Unit, modifier: Modifier = Modifier) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  Surface(
    onClick = onClick,
    interactionSource = interaction,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors = ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color.Transparent, contentColor = Color.White, focusedContentColor = Color.White),
    border = ClickableSurfaceDefaults.border(border = Border(BorderStroke(1.dp, Color.White.copy(alpha = 0.1f)), shape = MaterialTheme.shapes.small), focusedBorder = Ring.copy(shape = MaterialTheme.shapes.small)),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.04f),
    modifier = modifier,
  ) {
    Row(Modifier.glass(haze, Color.Black.copy(alpha = if (focused) 0.65f else 0.4f), 10.dp).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
      Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(8.dp)); Text(label, style = MaterialTheme.typography.labelLarge)
    }
  }
}

// The card in the credits: what plays next, and in how long. The clock holds while paused.
@Composable
private fun NextUp(nextKey: String, seconds: Int?, paused: Boolean, haze: HazeState, onPlay: () -> Unit, onCancel: () -> Unit, modifier: Modifier = Modifier) {
  var left by remember(seconds != null) { mutableStateOf(seconds) }
  LaunchedEffect(left, paused) {
    val l = left ?: return@LaunchedEffect
    if (paused) return@LaunchedEffect
    if (l <= 0) { onPlay(); return@LaunchedEffect }
    delay(1000); left = l - 1
  }
  Column(modifier.clip(MaterialTheme.shapes.medium).glass(haze, Color.Black.copy(alpha = 0.4f)).border(1.dp, Color.White.copy(alpha = 0.1f), MaterialTheme.shapes.medium).padding(12.dp)) {
    Text(stringResource(R.string.next_episode), style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.6f))
    Text(nextKey + (left?.let { "  ·  in ${it}s" } ?: ""), style = MaterialTheme.typography.titleMedium, color = Color.White)
    Spacer(Modifier.height(10.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
      SkoopButton(stringResource(R.string.play_now), onClick = onPlay, icon = Icons.Filled.PlayArrow)
      GhostButton("Cancel", onClick = onCancel, muted = false)
    }
  }
}

// dropdown-menu.tsx: rounded-md border bg-popover/80 glass, rows rounded-sm with
// the check on the left and bg-accent when focused.
@Composable
private fun Menu(items: List<Pair<String, () -> Unit>>, current: Int, haze: HazeState, modifier: Modifier = Modifier) {
  val first = remember { FocusRequester() }
  LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
  Column(modifier.width(320.dp).clip(MaterialTheme.shapes.small).glass(haze, Palette.card.copy(alpha = 0.8f)).border(1.dp, Palette.border, MaterialTheme.shapes.small).padding(4.dp)) {
    items.forEachIndexed { i, (label, pick) ->
      Surface(
        onClick = pick,
        shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.extraSmall),
        colors = ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Accent, contentColor = Palette.foreground, focusedContentColor = Palette.foreground),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
        modifier = Modifier.fillMaxWidth().then(if (i == current) Modifier.focusRequester(first) else Modifier),
      ) {
        Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 12.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
          Box(Modifier.size(16.dp), contentAlignment = Alignment.Center) { if (i == current) Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(16.dp)) }
          Spacer(Modifier.width(8.dp))
          Text(label, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
      }
    }
  }
}
