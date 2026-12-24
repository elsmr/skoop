package io.github.elsmr.skoop.ui

import android.os.SystemClock
import android.view.KeyEvent
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.keepScreenOn
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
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
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.compose.PlayerSurface
import androidx.media3.ui.compose.SURFACE_TYPE_SURFACE_VIEW
import androidx.media3.ui.compose.modifiers.resizeWithContentScale
import androidx.media3.ui.compose.state.rememberPresentationState
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.composables.icons.lucide.AudioLines
import com.composables.icons.lucide.Captions
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.cast.Controls
import io.github.elsmr.skoop.cast.MediaStatus
import io.github.elsmr.skoop.cast.Receiver
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.brings
import io.github.elsmr.skoop.net.iso3
import io.github.elsmr.skoop.net.language
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.player.BACKDROP_NAMES
import io.github.elsmr.skoop.player.Backdrop
import io.github.elsmr.skoop.player.COLOUR_NAMES
import io.github.elsmr.skoop.player.Cue
import io.github.elsmr.skoop.player.EDGE_NAMES
import io.github.elsmr.skoop.player.Edge
import io.github.elsmr.skoop.player.PGS
import io.github.elsmr.skoop.player.PRESET_NAMES
import io.github.elsmr.skoop.player.SKIP_REPEAT_MS
import io.github.elsmr.skoop.player.SKIP_REST_MS
import io.github.elsmr.skoop.player.SUBTITLE_COLORS
import io.github.elsmr.skoop.player.SUBTITLE_OPACITIES
import io.github.elsmr.skoop.player.SUBTITLE_PRESETS
import io.github.elsmr.skoop.player.SUBTITLE_SIZES
import io.github.elsmr.skoop.player.Skipping
import io.github.elsmr.skoop.player.SubtitleOverlay
import io.github.elsmr.skoop.player.SubtitleStyle
import io.github.elsmr.skoop.player.clock
import io.github.elsmr.skoop.player.downloadFront
import io.github.elsmr.skoop.player.loadPlayback
import io.github.elsmr.skoop.player.loadSubtitleStyle
import io.github.elsmr.skoop.player.parseSup
import io.github.elsmr.skoop.player.parseVtt
import io.github.elsmr.skoop.player.presetOf
import io.github.elsmr.skoop.player.presetStyle
import io.github.elsmr.skoop.player.probeCaps
import io.github.elsmr.skoop.player.saveSubtitleStyle
import io.github.elsmr.skoop.player.skipStep
import io.github.elsmr.skoop.player.stretches
import io.github.elsmr.skoop.wire.EpisodeView
import io.github.elsmr.skoop.wire.MediaFile
import io.github.elsmr.skoop.wire.Skip
import io.github.elsmr.skoop.wire.SubtitleTrack
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// How the file reaches the player: as it is, or remuxed by the daemon into
// HLS (video copied, Dolby Vision stripped to its base layer; audio to AAC
// when the box cannot decode it).
sealed interface Source {
  data object Direct : Source

  data class Hls(val audio: Int?, val aac: Boolean) : Source
}

fun introAt(skips: List<Skip>, t: Double) = skips.firstOrNull {
  it.kind == "intro" && it.end != null && t >= it.start && t < it.end - 1
}

fun creditsAt(skips: List<Skip>, t: Double) = skips.firstOrNull {
  it.kind == "credits" && t >= it.start && (it.end == null || t < it.end)
}

// Player.tsx `attempt`: one try at playing the file, one trace. The daemon's spans for its requests
// and the events it reports sit together; a fallback to the remux is a new attempt.
private data class Attempt(
  val trace: String,
  val source: String,
  val began: Long,
  val framed: Boolean = false,
  val stalledAt: Long? = null,
  val seeking: Boolean = false,
)

// W3C traceparent, flagged sampled: the daemon follows the caller's choice.
private fun traceparent(): String {
  fun hex(n: Int) = Random.nextBytes(n).joinToString("") { "%02x".format(it) }
  return "00-${hex(16)}-${hex(8)}-01"
}

// The part of the player that holds the remote's focus. What an arrow does follows from it.
private enum class Zone {
  Row,
  Bar,
  Chips,
  Centre,
  Panel,
}

private val Arrows = setOf(FocusDirection.Left, FocusDirection.Right, FocusDirection.Up, FocusDirection.Down)

// Where the chips and the panels stand: just above the bar.
private val PanelRise = 92.dp

private const val IDLE_MS = 3_000L
// A frame later than this after a skip's press gets the thumbnail in its place, if there is one.
private const val LATE_MS = 150L
// How often the front of a file still downloading is read.
private const val FRONT_MS = 3_000L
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
fun PlayerScreen(
  daemon: Daemon,
  live: Live,
  receiver: Receiver,
  imdbId: String,
  key: String,
  startAt: Double,
  title: String,
  onExit: () -> Unit,
  onNext: ((String) -> Unit)? = null,
  url: String? = null,
  subtitle: String? = null,
) {
  val context = LocalContext.current
  val userPrefs by live.prefs.collectAsStateWithLifecycle()
  val scope = rememberCoroutineScope()
  val caps = remember { probeCaps(context) }

  var file by remember { mutableStateOf<MediaFile?>(null) }
  var nextKey by remember { mutableStateOf<String?>(null) }
  // Episodes on disk after this one in its season.
  var seasonLeft by remember { mutableStateOf(0) }
  var source by remember { mutableStateOf<Source?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var position by remember { mutableStateOf(startAt) }
  var duration by remember { mutableStateOf(0.0) }
  var buffered by remember { mutableStateOf(0.0) }
  var paused by remember { mutableStateOf(false) }
  var buffering by remember { mutableStateOf(true) }
  var shown by remember { mutableStateOf(true) }
  var lastInput by remember { mutableStateOf(System.currentTimeMillis()) }
  var skipping by remember { mutableStateOf<Skipping?>(null) }
  // Seconds that can be played of a file still downloading; null once it is whole.
  var front by remember { mutableStateOf<Double?>(null) }
  var menu by remember { mutableStateOf<String?>(null) }
  var audioIdx by remember { mutableStateOf<Int?>(null) }
  var subId by remember { mutableStateOf<String?>(null) }
  var page by remember { mutableStateOf("tracks") }
  var allSubs by remember { mutableStateOf(false) }
  // A nudge shows at once; the daemon keeps it with the file for everyone.
  var nudged by remember { mutableStateOf<Map<String, Double>>(emptyMap()) }
  val stylePrefs = remember { context.getSharedPreferences("subtitles", android.content.Context.MODE_PRIVATE) }
  var styleSdr by remember { mutableStateOf(loadSubtitleStyle(stylePrefs, false)) }
  var styleHdr by remember { mutableStateOf(loadSubtitleStyle(stylePrefs, true)) }
  val playback = remember { loadPlayback(stylePrefs) }
  // The viewer's languages: the account's (Settings on the web), else the device's, best first.
  val locales = LocalConfiguration.current.locales
  val deviceLanguages = remember(locales) { (0 until locales.size()).map { iso3(locales[it].toLanguageTag()) } }
  val languages = userPrefs.languages?.map(::iso3)?.takeIf { it.isNotEmpty() } ?: deviceLanguages
  val audioLanguages = userPrefs.audio?.map(::iso3)?.takeIf { it.isNotEmpty() } ?: deviceLanguages
  // Episode names, for the header and Next up; a film has none.
  var episodes by remember { mutableStateOf<List<EpisodeView>>(emptyList()) }
  LaunchedEffect(imdbId) {
    if (key != "movie") {
      val d = daemon.item(imdbId)
      if (d is Outcome.Ok) episodes = d.value.seasons.flatMap { it.episodes }
    }
  }
  val episodeName = { k: String -> listOfNotNull(k, episodes.firstOrNull { it.key == k }?.title).joinToString(" · ") }
  var cues by remember { mutableStateOf<List<Cue>>(emptyList()) }
  var windows by remember { mutableStateOf<Set<Int>>(emptySet()) }
  var skippedIntro by remember { mutableStateOf(false) }
  // Asked for a frame and not shown one yet, and how many have been shown.
  var awaiting by remember { mutableStateOf(false) }
  var frames by remember { mutableStateOf(0) }
  var preparing by remember { mutableStateOf(false) }
  // The file is on its way and not listed yet.
  var arriving by remember { mutableStateOf(false) }
  var nextCancelled by remember { mutableStateOf(false) }
  var ended by remember { mutableStateOf(false) }
  // The cast URL is played as given once; anything the viewer changes here is built by the app.
  var given by remember { mutableStateOf(url) }
  val bar = remember { FocusRequester() }
  val chip = remember { FocusRequester() }
  val centre = remember { FocusRequester() }
  val playButton = remember { FocusRequester() }
  val failure = remember { FocusRequester() }
  var zone by remember { mutableStateOf<Zone?>(null) }
  // Leaving the composition says nothing to onFocusChanged, so a zone is asked for again when what it held goes.
  val inZone = { z: Zone ->
    Modifier.onFocusChanged { if (it.hasFocus) zone = z else if (zone == z) zone = null }
  }
  // Player.tsx `viewer`: tells the daemon this player's remux apart from another on the same file.
  val viewer = remember { java.util.UUID.randomUUID().toString().take(8) }
  var attempt by remember { mutableStateOf<Attempt?>(null) }
  var videoDecoder by remember { mutableStateOf<String?>(null) }
  // Counts up as playback is resumed; each pops the play mark in the middle.
  var played by remember { mutableStateOf(0) }
  val snapshot by live.snapshot.collectAsStateWithLifecycle()

  val player = remember {
    val selector =
      DefaultTrackSelector(context).apply { parameters = buildUponParameters().setTunnelingEnabled(true).build() }
    val renderers = DefaultRenderersFactory(context).setEnableDecoderFallback(true)
    // Every request to the daemon carries the current bearer; the token is kept fresh below. A cast
    // URL is minted for the address the daemon reaches the TV by, with its own token; a bearer for
    // another origin on top of it is refused.
    // The daemon remuxes a whole segment before its first byte goes out, so a heavy one can sit
    // past Media3's 8 s default; a retry means fetching the segment again.
    val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true).setReadTimeoutMs(30_000)
    val signed =
      ResolvingDataSource.Factory(http) { raw ->
        val spec = attempt?.let { raw.withAdditionalHeaders(mapOf("traceparent" to it.trace)) } ?: raw
        val token = daemon.bearerNow()
        val base = daemon.base
        if (token != null && base != null && spec.uri.toString().startsWith(base))
          spec.withAdditionalHeaders(mapOf("Authorization" to "Bearer $token"))
        else spec
      }
    // The default load control stops reading once its byte budget is full, which a
    // 4K remux fills in a few seconds; count time, and keep two minutes ahead when
    // the link allows. Playback resumes with five seconds in hand, not two.
    val buffers =
      DefaultLoadControl.Builder()
        .setBufferDurationsMs(30_000, 120_000, 2_500, 5_000)
        .setPrioritizeTimeOverSizeThresholds(true)
        .build()
    ExoPlayer.Builder(context, renderers)
      .setTrackSelector(selector)
      .setLoadControl(buffers)
      .setMediaSourceFactory(DefaultMediaSourceFactory(signed))
      .setAudioAttributes(AudioAttributes.DEFAULT, true)
      .setHandleAudioBecomingNoisy(true)
      .build()
  }

  fun tell(event: String, extra: JsonObjectBuilder.() -> Unit = {}) {
    val a = attempt ?: return
    val body = buildJsonObject {
      put("event", event)
      put("source", a.source)
      put("position", player.currentPosition.coerceAtLeast(0) / 1000.0)
      extra()
    }
    scope.launch { daemon.playback(imdbId, key, body, a.trace) }
  }
  // What the box is actually decoding, which is what a codec failure is about.
  fun JsonObjectBuilder.decoding() {
    player.videoFormat?.let { put("video", it.codecs ?: it.sampleMimeType ?: "?") }
    player.audioFormat?.let { put("audio", it.codecs ?: it.sampleMimeType ?: "?") }
    videoDecoder?.let { put("decoder", it) }
  }
  val since = { from: Long -> SystemClock.elapsedRealtime() - from }

  val wake = {
    lastInput = System.currentTimeMillis()
    shown = true
  }
  val status = {
    MediaStatus(
      state =
        when {
          error != null -> "IDLE"
          // A skip holds playback, which is nobody's pause and no stall.
          buffering && skipping == null -> "BUFFERING"
          paused -> "PAUSED"
          else -> "PLAYING"
        },
      currentTime = position,
      duration = duration.takeIf { it > 0 },
      contentId =
        player.currentMediaItem?.localConfiguration?.uri?.toString() ?: url ?: daemon.url("/media/$imdbId/$key/file"),
    )
  }
  // How far a seek may go: the end, or what has downloaded.
  val limit = { front ?: duration }
  val release = {
    skipping = null
    awaiting = false
    attempt = attempt?.copy(seeking = true)
    player.setScrubbingModeEnabled(false)
    player.setSeekParameters(SeekParameters.EXACT)
  }
  val seekTo = { t: Double ->
    val clamped = t.coerceIn(0.0, limit().takeIf { it > 0 } ?: t)
    position = clamped
    release()
    player.seekTo((clamped * 1000).toLong())
    ended = false
    receiver.report(status())
  }
  // The picture follows every press, nearest keyframe first. Media3's scrubbing mode is what makes
  // that bearable: playback and sound are held without counting as a pause, and it runs one seek at
  // a time, keeping only the newest asked for meanwhile. seekTo above ends it, exactly on target.
  val skipBy = { by: Double ->
    if (duration > 0 && error == null) {
      val next = (skipping ?: Skipping(position)).press(by, limit())
      // Set before the player hears of it: it calls its listener back at once.
      skipping = next
      position = next.at
      if (next.presses == 1) {
        player.setSeekParameters(SeekParameters.CLOSEST_SYNC)
        player.setScrubbingModeEnabled(true)
      }
      if (!next.stuck) {
        awaiting = true
        player.seekTo((next.at * 1000).toLong())
      }
      if (menu == null && zone != Zone.Centre) runCatching { bar.requestFocus() }
    }
  }
  val settle = { skipping?.let { seekTo(it.at) } }
  LaunchedEffect(skipping) {
    if (skipping == null) return@LaunchedEffect
    delay(SKIP_REST_MS)
    settle()
  }
  // A wait short enough to pass unnoticed is not worth a spinner, and a skip shows none.
  var stalled by remember { mutableStateOf(false) }
  LaunchedEffect(buffering, skipping == null) {
    stalled = false
    if (!buffering || skipping != null) return@LaunchedEffect
    delay(400)
    stalled = true
  }
  var late by remember { mutableStateOf(false) }
  LaunchedEffect(awaiting, frames) {
    late = false
    if (!awaiting) return@LaunchedEffect
    delay(LATE_MS)
    late = true
  }
  val play = {
    settle()
    if (player.playbackState == Player.STATE_ENDED) seekTo(0.0)
    if (paused) played += 1
    player.play()
    wake()
  }
  val pause = {
    settle()
    player.pause()
    wake()
  }
  val toggle = { if (paused) play() else pause() }
  // A remote's arrows repeat while held: at a readable pace, in steps that grow with the hold.
  var stepped by remember { mutableStateOf(0L) }
  val hold = { e: KeyEvent, by: (heldMs: Long) -> Double ->
    if (e.repeatCount == 0 || e.eventTime - stepped >= SKIP_REPEAT_MS) {
      stepped = e.eventTime
      skipBy(by(e.eventTime - e.downTime))
    }
  }
  // Back climbs out of a menu page, then hides the chrome, then leaves. Registered as a
  // back callback, not a key: Android 16+ no longer dispatches KEYCODE_BACK to the view tree.
  val back = {
    when {
      menu != null -> {
        page =
          when (page) {
            "tracks" -> {
              menu = null
              "tracks"
            }
            "style",
            "offset" -> "tracks"
            else -> "style"
          }
        wake()
      }
      skipping != null -> seekTo(skipping!!.origin)
      shown && !paused -> shown = false
      else -> onExit()
    }
  }
  BackHandler(onBack = back)
  // The end of the file, reported by the player or reached by the clock: after a seek into the
  // last second the Streamer's tunneled decoder plays on past it and never reports the end.
  val finish = {
    if (!ended) {
      ended = true
      player.pause()
      receiver.report(status().copy(state = "IDLE", idleReason = "FINISHED"))
      scope.launch { daemon.markWatched(imdbId, key) }
      if (nextKey == null || onNext == null || nextCancelled || !playback.autoplay) onExit()
    }
  }
  val controls = remember {
    // Inside the object the names above would resolve to its own members.
    val resume = play
    val halt = pause
    val jump = seekTo
    val now = status
    object : Controls {
      override fun play() {
        resume()
      }

      override fun pause() {
        halt()
      }

      // A jump from the phone shows as a skip, as packages/receiver shows one; a nudge under a second does not.
      override fun seekTo(seconds: Double) {
        if (Math.abs(seconds - position) >= 1) skipBy(seconds - position) else jump(seconds)
        wake()
      }

      override fun stop() = onExit()

      override fun subtitles(id: String?) {
        subId = id
      }

      override fun status() = now()
    }
  }
  DisposableEffect(Unit) {
    receiver.attach(controls)
    onDispose { receiver.detach(controls) }
  }

  val notInLibrary = stringResource(R.string.file_not_in_library)
  val cannotDecode = stringResource(R.string.cannot_decode_video)
  val indexingFailed = stringResource(R.string.indexing_failed)
  // The file: what it holds decides how it is played. Play now opens the player before the
  // download has its file list, and a listed file has nothing to play until its first seconds
  // are here (Daemon.files leaves it out until then): while a download that plays in flight
  // brings it, ask again (PlayerPage.tsx `unlisted`). The first seconds are waited out
  // regardless, as the snapshot may not show the download Play now just added.
  LaunchedEffect(imdbId, key) {
    val opened = SystemClock.elapsedRealtime()
    val inFlight = {
      live.snapshot.value?.downloads?.any {
        it.state == "downloading" && it.stream == true && brings(it.imdbId, it.episodeKey, imdbId, key)
      } == true
    }
    // A failed poll is asked again while the download is under way, and the list once more after
    // it settles, as it may have settled between the poll and the check.
    val waiting = { inFlight() || SystemClock.elapsedRealtime() - opened < 5_000 }
    var got = daemon.files(imdbId)
    while ((got !is Outcome.Ok || got.value.none { it.key == key }) && waiting()) {
      arriving = true
      delay(1_500)
      got = daemon.files(imdbId)
    }
    if (arriving) got = daemon.files(imdbId)
    arriving = false
    when (val r = got) {
      is Outcome.Ok -> {
        val f = r.value.firstOrNull { it.key == key }
        if (f == null) {
          error = notInLibrary
          return@LaunchedEffect
        }
        file = f
        nextKey = r.value.map { it.key }.filter { it > key && it != "movie" }.minOrNull()
        seasonLeft = r.value.count { it.key > key && it.key.take(3) == key.take(3) }
        val video = f.video?.codec
        val cast = url?.let(android.net.Uri::parse)
        // labels.ts defaultAudio: the first of the viewer's languages with a track, else the file's default, else the
        // first.
        val audio =
          cast?.getQueryParameter("audio")?.toIntOrNull()?.let { i -> f.audio.firstOrNull { it.index == i } }
            ?: audioLanguages.firstNotNullOfOrNull { l -> f.audio.firstOrNull { a -> a.lang?.let(::iso3) == l } }
            ?: f.audio.firstOrNull { it.default }
            ?: f.audio.firstOrNull()
        source =
          when {
            cast != null ->
              if ("/hls/" in cast.path.orEmpty())
                Source.Hls(audio = audio?.index, aac = cast.getQueryParameter("aac") != null)
              else Source.Direct
            video != null && video !in caps.video -> {
              error = cannotDecode.format(video)
              null
            }
            // cast.ts `fit`: the same rule the daemon applies when it picks the source for a cast.
            (f.video?.hdr == "dv" && "dv" !in caps.video) || (audio != null && audio.codec !in caps.audio) ->
              Source.Hls(audio = audio?.index, aac = audio != null && audio.codec !in caps.audio)
            else -> Source.Direct
          }
        audioIdx = audio?.index
        // useSubtitles.ts: the first non-forced track in the viewer's languages is on from
        // the start, and the menu offers only those languages until asked for all
        // (subtitles.ts offersAll: a list of five or fewer is offered whole).
        val wanted = preferred(f, languages)
        subId =
          if (cast != null) subtitle else if (playback.subtitlesOn) wanted.firstOrNull { !it.forced }?.id else null
        allSubs = wanted.isEmpty() || f.subtitles.size <= 5
      }
      is Outcome.Err -> error = r.message
    }
  }

  // Load whatever `source` says, from where playback stands. The remux needs
  // the file's keyframe index; a file without one is indexed first, as the
  // web player does. As PlayerPage.tsx: every pushed snapshot without a row
  // for this file may mean it is done, so the files are read again then;
  // absence, not a pending row going away, because a fast index can start and
  // settle between two pushes. Rows are matched by file name: their
  // episodeKey is the download's (a season pack's "S01") or none.
  LaunchedEffect(source) {
    var f = file ?: return@LaunchedEffect
    val s = source ?: return@LaunchedEffect
    if (s is Source.Hls && !f.indexed) {
      preparing = true
      daemon.index(imdbId, key)
      var failure: String? = null
      live.snapshot.first { snap ->
        val row = snap?.indexing?.firstOrNull { it.imdbId == imdbId && it.name == f.name }
        when {
          // The daemon giving up shows only in its snapshot; the file keeps reading `indexed: false`.
          row?.state == "failed" -> {
            failure = row.error ?: indexingFailed
            true
          }
          row != null -> false
          else ->
            when (val r = daemon.files(imdbId)) {
              is Outcome.Ok -> {
                r.value
                  .firstOrNull { it.key == key }
                  ?.let {
                    f = it
                    file = it
                  }
                f.indexed
              }
              is Outcome.Err -> {
                failure = r.message
                true
              }
            }
        }
      }
      preparing = false
      failure?.let {
        error = it
        return@LaunchedEffect
      }
    }
    val at = position
    val once = given
    given = null
    val item =
      when {
        once != null ->
          MediaItem.Builder()
            .setUri(once)
            .setMimeType(if (s is Source.Hls) MimeTypes.APPLICATION_M3U8 else null)
            .build()
        s !is Source.Hls -> MediaItem.fromUri(daemon.url("/media/$imdbId/$key/file"))
        else -> {
          val q =
            listOfNotNull("s=$viewer", s.audio?.let { "audio=$it" }, if (s.aac) "aac" else null, "notext")
              .joinToString("&")
          MediaItem.Builder()
            .setUri(daemon.url("/media/$imdbId/$key/hls/master.m3u8?$q"))
            .setMimeType(MimeTypes.APPLICATION_M3U8)
            .build()
        }
      }
    attempt = Attempt(traceparent(), if (s is Source.Hls) "hls" else "direct", SystemClock.elapsedRealtime())
    tell("start") {
      put("position", at)
      f.video?.let { put("video", it.codec) }
      f.audio.firstOrNull { it.index == (if (s is Source.Hls) s.audio else audioIdx) }?.let { put("audio", it.codec) }
    }
    player.setMediaItem(item, (at * 1000).toLong())
    player.prepare()
    player.playWhenReady = true
    f.duration?.let { duration = it }
  }

  DisposableEffect(player) {
    val listener =
      object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
          attempt?.let { a ->
            if (state == Player.STATE_BUFFERING && a.framed && a.stalledAt == null && !a.seeking && skipping == null)
              attempt = a.copy(stalledAt = SystemClock.elapsedRealtime())
            if (state == Player.STATE_READY) {
              a.stalledAt?.let { at -> tell("stall") { put("ms", since(at)) } }
              attempt = a.copy(stalledAt = null, seeking = false)
            }
          }
          buffering = state == Player.STATE_BUFFERING
          // A skip may touch the end on its way; only settling there finishes the film.
          if (skipping != null) return
          if (state == Player.STATE_ENDED) finish() else receiver.report(status())
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = held()

        override fun onPlaybackSuppressionReasonChanged(reason: Int) = held()

        // Paused by the viewer, or by the system taking the sound away; never by a skip.
        private fun held() {
          paused =
            !player.playWhenReady ||
              player.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS
          if (skipping == null) receiver.report(status())
        }

        override fun onPositionDiscontinuity(
          old: Player.PositionInfo,
          new: Player.PositionInfo,
          reason: Int,
        ) {
          if (reason == Player.DISCONTINUITY_REASON_SEEK) attempt = attempt?.copy(seeking = true)
        }

        // Again after every seek, so this is also when a skip's frame is on screen.
        override fun onRenderedFirstFrame() {
          awaiting = false
          frames += 1
          val a = attempt ?: return
          if (a.framed) return
          attempt = a.copy(framed = true)
          tell("first_frame") {
            put("ms", since(a.began))
            decoding()
          }
        }

        override fun onPlayerError(e: PlaybackException) {
          skipping?.let { position = it.at }
          release()
          // The box disowned a codec it claimed: the remux gets one more try before giving up. A
          // bitstream the HDMI chain will not take (DTS on the Streamer) is an audio track that
          // underruns until the player times out, not a decoder that refuses.
          val decoder =
            e.errorCode in
              setOf(
                PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
                PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
                PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
                PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
                PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED,
                PlaybackException.ERROR_CODE_TIMEOUT,
                PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
              )
          val failed = if (source == Source.Direct && decoder) "fallback" else "error"
          tell(failed) {
            put("code", e.errorCodeName)
            put("message", (e.cause?.message ?: e.message ?: "").take(300))
            decoding()
          }
          if (source == Source.Direct && decoder) {
            receiver.error(e.errorCodeName, "${e.message ?: ""}; retrying remuxed")
            position = player.currentPosition / 1000.0
            source = Source.Hls(audioIdx, aac = true)
          } else {
            error =
              e.errorCodeName.removePrefix("ERROR_CODE_").lowercase().replace('_', ' ').replaceFirstChar {
                it.uppercase()
              }
            receiver.error(e.errorCodeName, e.message ?: "")
            receiver.report(status().copy(state = "IDLE", idleReason = "ERROR"))
          }
        }
      }
    val analytics =
      object : AnalyticsListener {
        override fun onVideoDecoderInitialized(
          eventTime: AnalyticsListener.EventTime,
          decoderName: String,
          initializedTimestampMs: Long,
          initializationDurationMs: Long,
        ) {
          videoDecoder = decoderName
        }
      }
    player.addListener(listener)
    player.addAnalyticsListener(analytics)
    onDispose {
      player.removeListener(listener)
      player.removeAnalyticsListener(analytics)
      player.release()
    }
  }

  // HOME or the screensaver takes the screen away; the film should not carry on behind it.
  LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
    settle()
    player.pause()
  }

  // Position, idle timer, subtitle windows and the token: one clock.
  LaunchedEffect(player) {
    var tick = -1
    var fresh = 0L
    while (true) {
      if (player.playbackState != Player.STATE_IDLE && skipping == null) position = player.currentPosition / 1000.0
      buffered = player.bufferedPosition / 1000.0
      // A remux of a file still downloading is only as long as its front; the file knows better.
      if (player.duration > 0 && file?.downloading == null) duration = player.duration / 1000.0
      if (player.isPlaying && duration > 0 && position >= duration) finish()
      if (shown && !paused && menu == null && skipping == null && System.currentTimeMillis() - lastInput > IDLE_MS)
        shown = false
      val t = (position / 10).toInt()
      if (t != tick && !paused && player.isPlaying) {
        tick = t
        report(daemon, imdbId, key, file, position, duration, attempt?.trace)
      }
      if (System.currentTimeMillis() - fresh > 300_000) {
        fresh = System.currentTimeMillis()
        daemon.keepFresh()
      }
      delay(250)
    }
  }
  LaunchedEffect(paused) {
    if (paused && position > 0) report(daemon, imdbId, key, file, position, duration, attempt?.trace)
  }
  DisposableEffect(Unit) {
    onDispose {
      val f = file
      val at = position
      // Closing mid-episode is the position that matters most; the screen's own
      // scope is cancelled in this same pass, so the request outlives it on its own.
      if (at > 0)
        CoroutineScope(Dispatchers.IO).launch {
          if (f != null && creditsAt(f.skips, at) != null) daemon.markWatched(imdbId, key, attempt?.trace)
          else daemon.report(imdbId, key, at, duration.takeIf { it > 0 }, attempt?.trace)
        }
    }
  }

  LaunchedEffect(file?.downloading != null) {
    if (file?.downloading == null) return@LaunchedEffect
    while (true) {
      val r = daemon.bytes("/media/$imdbId/$key/hls/index.m3u8?s=$viewer&notext")
      if (r is Outcome.Ok) {
        front = downloadFront(r.value.decodeToString())
        if (front == null) break
      }
      delay(FRONT_MS)
    }
  }

  // Subtitles: the track's cues, fetched whole for a sidecar and in windows for an embedded one.
  val track = file?.subtitles?.firstOrNull { it.id == subId }
  LaunchedEffect(track?.id) {
    cues = emptyList()
    windows = emptySet()
  }
  LaunchedEffect(track?.id, (position / WINDOW).toInt(), (position % WINDOW > WINDOW * 0.75)) {
    val tr = track ?: return@LaunchedEffect
    val wanted =
      if (tr.source == "embedded")
        listOfNotNull(
          (position / WINDOW).toInt(),
          ((position / WINDOW).toInt() + 1).takeIf { position % WINDOW > WINDOW * 0.75 },
        )
      else listOf(0)
    for (n in wanted) {
      if (n in windows) continue
      windows = windows + n
      val path =
        "/media/$imdbId/$key/subs/${tr.id}" +
          if (tr.source == "embedded") "?from=${n * WINDOW}&to=${(n + 1) * WINDOW}" else ""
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
  // Cues are timed against the file; the remux adds `offset`, the daemon's measured
  // timing shifts it, and the viewer's nudge sits on top of that.
  val auto = track?.timing?.offset ?: 0.0
  val manual = track?.let { nudged[it.id] ?: it.timing?.manual } ?: 0.0
  val cueTime = position - (if (source is Source.Hls) (file?.offset ?: 0.0) else 0.0) - auto - manual
  val active =
    remember(cues, cueTime.toInt() * 10 + ((cueTime * 10) % 10).toInt()) {
      cues.filter { it.start <= cueTime && cueTime < it.end }
    }
  val hdr = file?.video?.hdr != null && caps.hdr
  val subStyle = if (hdr) styleHdr else styleSdr
  val setStyle = { st: SubtitleStyle ->
    if (hdr) styleHdr = st else styleSdr = st
    saveSubtitleStyle(stylePrefs, hdr, st)
  }

  val f = file
  // Neither is offered while a skip passes through it.
  val intro = f?.let { introAt(it.skips, position) }?.takeIf { skipping == null && error == null }
  val credits = f?.let { creditsAt(it.skips, position) }?.takeIf { skipping == null }
  // Back before the credits, Next episode is offered again when they come round.
  LaunchedEffect(credits == null) { if (credits == null && skipping == null) nextCancelled = false }
  val offer =
    nextKey != null && onNext != null && !nextCancelled && error == null && menu == null && (ended || credits != null)
  // Registered after `back`, so it wins while the card is up.
  BackHandler(enabled = offer) { if (ended) onExit() else nextCancelled = true }
  // Only an intro the daemon is sure of is jumped unasked; a guess still offers the chip.
  LaunchedEffect(intro?.start) {
    val i = intro ?: return@LaunchedEffect
    if (playback.autoSkip && i.confirmed && !skippedIntro) {
      seekTo(i.end!!)
      skippedIntro = true
    }
  }
  val chipUp = offer || (intro != null && menu == null)

  // Everything shows, or while a skip runs with the rest hidden only the bar.
  val full = shown || paused || menu != null || error != null
  val barUp = full || skipping != null
  val fade = tween<Float>(Tokens.Duration.slow, easing = Tokens.Easing.out)
  val chrome by animateFloatAsState(if (full) 1f else 0f, fade, label = "chrome")
  val footer by animateFloatAsState(if (barUp) 1f else 0f, fade, label = "footer")
  val rise by animateDpAsState(if (barUp) PanelRise else 40.dp, tween(Tokens.Duration.slow), label = "rise")

  // Key events reach the handler below only through a focused descendant, so something always has
  // focus: a chip takes it as it appears, the centre button as the film pauses, else the bar.
  LaunchedEffect(error, file != null, chipUp) {
    if (menu != null) return@LaunchedEffect
    val to = if (error != null) failure else if (chipUp) chip else if (paused) centre else bar
    if (error != null || chipUp || zone == null || zone == Zone.Chips) runCatching { to.requestFocus() }
  }
  LaunchedEffect(paused) {
    if (paused && zone != Zone.Row && zone != Zone.Chips && menu == null) runCatching { centre.requestFocus() }
    if (!paused && (zone == Zone.Centre || zone == null)) runCatching { bar.requestFocus() }
  }
  LaunchedEffect(full) { if (!full && zone == Zone.Row) bar.requestFocus() }

  // An arrow's way through the player, up from the row: the row, the bar, a chip or the centre
  // button. ←/→ skip everywhere but along the row and between the two chips of the credits.
  val arrow = { e: KeyEvent ->
    val dir = if (e.keyCode == KeyEvent.KEYCODE_DPAD_LEFT) -1 else 1
    if ((full && zone == Zone.Row) || (offer && zone == Zone.Chips)) {
      wake()
      false
    } else {
      if (full) wake()
      hold(e) { dir * skipStep(it) }
      true
    }
  }
  val climb = { up: Boolean ->
    val above = if (chipUp) chip else if (paused) centre else null
    val to =
      when {
        !full -> if (chipUp) chip else bar
        zone == Zone.Row -> if (up) bar else null
        zone == Zone.Bar -> if (up) above else playButton
        else -> if (up) null else bar
      }
    // Up past the last thing there is puts the film back on its own.
    if (full && up && zone == Zone.Bar && above == null) shown = false else wake()
    if (to != null) runCatching { to.requestFocus() }
  }
  // OK acts on the button that has focus, on its release; anywhere else it plays or pauses.
  val confirm = {
    if (skipping != null) {
      settle()
      true
    } else if (zone == Zone.Chips || (full && (zone == Zone.Row || zone == Zone.Centre || error != null))) {
      wake()
      false
    } else {
      toggle()
      true
    }
  }
  // A press handled here is handled whole: its release would click whatever has focus by then.
  var taken by remember { mutableStateOf(0) }
  // Counted per composable: during a player-to-player transition the outgoing screen must not clear it.
  Box(
    Modifier.fillMaxSize().keepScreenOn().background(Palette.scrim).onPreviewKeyEvent { event ->
      val e = event.nativeKeyEvent
      val code = e.keyCode
      if (e.action != KeyEvent.ACTION_DOWN) return@onPreviewKeyEvent (code == taken).also { if (it) taken = 0 }
      val held = e.repeatCount > 0
      val handled =
        when (code) {
          KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
          KeyEvent.KEYCODE_HEADSETHOOK -> {
            if (!held) toggle()
            true
          }
          KeyEvent.KEYCODE_MEDIA_PLAY -> {
            play()
            true
          }
          KeyEvent.KEYCODE_MEDIA_PAUSE -> {
            pause()
            true
          }
          KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
            hold(e) { 30.0 }
            true
          }
          KeyEvent.KEYCODE_MEDIA_REWIND -> {
            hold(e) { -30.0 }
            true
          }
          KeyEvent.KEYCODE_MEDIA_STOP -> {
            onExit()
            true
          }
          // Player.tsx shortcuts a remote has keys for: n plays what is next, Home
          // restarts, c cycles the offered tracks, a digit jumps to that tenth.
          KeyEvent.KEYCODE_MEDIA_NEXT -> {
            val n = nextKey
            if (n != null && onNext != null) onNext(n)
            true
          }
          KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
            seekTo(0.0)
            wake()
            true
          }
          KeyEvent.KEYCODE_CAPTIONS -> {
            if (f != null) {
              val ids = (if (allSubs) f.subtitles else preferred(f, languages)).map { it.id }
              subId = ids.getOrNull(ids.indexOf(subId) + 1)
            }
            wake()
            true
          }
          in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> {
            if (duration > 0) seekTo(duration * (code - KeyEvent.KEYCODE_0) / 10)
            wake()
            true
          }
          KeyEvent.KEYCODE_ESCAPE -> {
            back()
            true
          }
          KeyEvent.KEYCODE_BACK -> false
          else ->
            if (menu != null) {
              wake()
              false
            } else
              when (code) {
                KeyEvent.KEYCODE_DPAD_LEFT,
                KeyEvent.KEYCODE_DPAD_RIGHT -> arrow(e)
                KeyEvent.KEYCODE_DPAD_UP,
                KeyEvent.KEYCODE_DPAD_DOWN -> {
                  climb(code == KeyEvent.KEYCODE_DPAD_UP)
                  true
                }
                KeyEvent.KEYCODE_DPAD_CENTER,
                KeyEvent.KEYCODE_ENTER,
                KeyEvent.KEYCODE_NUMPAD_ENTER -> if (held && code == taken) true else confirm()
                else -> {
                  wake()
                  false
                }
              }
        }
      if (handled) taken = code
      handled
    },
  ) {
    // PlayerSurface itself takes whatever size it is given; the video's own
    // ratio letterboxes it, as <video> does in the browser.
    // A SurfaceView is a hole in what Compose draws, so nothing here can frost
    // the picture: the chrome over it is tint and border. A TextureView would
    // frost it at the price of tunneling, frame timing and HDR output
    // (https://developer.android.com/media/media3/ui/surface), and the box's
    // compositor blur (FLAG_BLUR_BEHIND) is off on the Google TV Streamer.
    val presentation = rememberPresentationState(player)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
      PlayerSurface(
        player,
        surfaceType = SURFACE_TYPE_SURFACE_VIEW,
        modifier = Modifier.resizeWithContentScale(ContentScale.Fit, presentation.videoSizeDp),
      )
      if (presentation.coverSurface) Box(Modifier.matchParentSize().background(Palette.scrim))
    }

    f?.trickplay?.let { tp ->
      if (skipping != null) Stopgap({ n -> "/media/$imdbId/$key/trickplay/$n" }, tp, position, show = late, daemon)
    }

    // The line under a moving picture is the one being left.
    if (skipping == null) SubtitleOverlay(active, subStyle, raised = full)

    if ((preparing || arriving) && error == null) {
      val ratio = snapshot?.indexing?.firstOrNull { it.imdbId == imdbId && it.name == file?.name }?.ratio
      Column(
        Modifier.align(Alignment.Center).width(448.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        Spinner(Modifier.size(32.dp))
        Spacer(Modifier.height(12.dp))
        Text(
          dots(
            if (arriving) stringResource(R.string.fetching_metadata)
            else if (ratio == null) stringResource(R.string.preparing_for_playback)
            else stringResource(R.string.preparing_for_playback_progress, "${Math.round(ratio * 100)}%"),
          ),
          style = MaterialTheme.typography.bodyMedium,
          color = Palette.scrimForeground.copy(alpha = 0.8f),
        )
        Spacer(Modifier.height(12.dp))
        Text(
          stringResource(if (arriving) R.string.downloading_hint else R.string.preparing_hint),
          style = MaterialTheme.typography.bodySmall,
          color = Palette.scrimForeground.copy(alpha = 0.5f),
          textAlign = TextAlign.Center,
        )
      }
    } else if (stalled && error == null) Spinner(Modifier.align(Alignment.Center).size(40.dp))
    if (error != null)
      Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
          stringResource(R.string.cannot_play_this),
          style = MaterialTheme.typography.titleLarge,
          color = Palette.scrimForeground,
        )
        Spacer(Modifier.height(6.dp))
        Text(error!!, style = MaterialTheme.typography.bodyMedium, color = Palette.scrimForeground.copy(alpha = 0.7f))
        Spacer(Modifier.height(16.dp))
        SkoopButton(
          stringResource(R.string.back),
          onClick = onExit,
          primary = false,
          modifier = Modifier.focusRequester(failure),
        )
      }

    CentrePlay(
      paused && menu == null && error == null && !preparing && !arriving,
      position,
      onClick = play,
      focus = Modifier.focusRequester(centre).then(inZone(Zone.Centre)),
      modifier = Modifier.align(Alignment.Center),
    )
    PlayFlash(played, Modifier.align(Alignment.Center))
    SkipSpoken(skipping)

    // Top: the title, from-black/70 to transparent. No close button: BACK leaves.
    Row(
      Modifier.align(Alignment.TopStart)
        .graphicsLayer { alpha = chrome }
        .fillMaxWidth()
        .background(Brush.verticalGradient(0f to Palette.scrim.copy(alpha = 0.7f), 1f to Color.Transparent))
        .padding(start = PageX, end = PageX, top = 16.dp, bottom = 48.dp),
      verticalAlignment = Alignment.Top,
    ) {
      Column(
        Modifier.weight(1f).padding(top = 4.dp).graphicsLayer { chromeDrift(chrome, TransformOrigin(0f, 0f), -1) },
      ) {
        Text(
          title,
          style = MaterialTheme.typography.titleLarge,
          color = Palette.scrimForeground,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        if (key != "movie")
          Text(
            dots(episodeName(key)),
            style = MaterialTheme.typography.bodyMedium,
            color = Palette.scrimForeground.copy(alpha = 0.7f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
      }
    }

    // Skip intro, or in the credits Next episode, sits above the bar, bottom right.
    val chips = Modifier.align(Alignment.BottomEnd).padding(end = PageX).offset { IntOffset(0, -rise.roundToPx()) }
    if (offer) {
      val secs =
        when {
          !playback.autoplay -> null
          ended -> 5
          credits?.confirmed == true -> 10
          else -> null
        }
      key(ended) {
        NextUp(
          seasonLeft,
          secs,
          paused && !ended,
          dismiss = stringResource(if (ended) R.string.cancel else R.string.watch_credits),
          focus = Modifier.focusRequester(chip),
          onPlay = { onNext!!(nextKey!!) },
          onCancel = { if (ended) onExit() else nextCancelled = true },
          modifier = chips.then(inZone(Zone.Chips)).focusGroup(),
        )
      }
    } else if (chipUp && intro != null)
      Chip(
        stringResource(R.string.skip_intro),
        onClick = {
          seekTo(intro.end!!)
          skippedIntro = true
        },
        modifier = chips.then(inZone(Zone.Chips)).focusRequester(chip),
        icon = FastForwardFilled,
      )

    // Bottom: the bar and the controls, from-black/80 to transparent.
    // The gradient only fades; the controls inside it drift and scale, so no scaled edge shows.
    Column(Modifier.align(Alignment.BottomStart).graphicsLayer { alpha = footer }) {
      Column(
        Modifier.fillMaxWidth()
          .background(Brush.verticalGradient(0f to Color.Transparent, 1f to Palette.scrim.copy(alpha = 0.85f)))
          .padding(start = PageX, end = PageX, top = 96.dp, bottom = 22.dp)
          .graphicsLayer { chromeDrift(footer, TransformOrigin(0.5f, 1f), 1) },
      ) {
        ProgressBar(
          position = position,
          buffered = buffered,
          duration = duration,
          front = front,
          skipping = skipping,
          stretches = remember(f, duration) { stretches(f?.skips.orEmpty(), duration) },
          onSeek = seekTo,
          modifier = Modifier.focusRequester(bar).then(inZone(Zone.Bar)),
        )
        Row(
          Modifier.graphicsLayer { alpha = chrome }
            .then(inZone(Zone.Row))
            .focusProperties { this.onExit = { if (requestedFocusDirection in Arrows) cancelFocusChange() } }
            .focusGroup(),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          IconControl(
            if (paused) PlayFilled else PauseFilled,
            stringResource(if (paused) R.string.play else R.string.pause),
            onClick = toggle,
            modifier = Modifier.focusRequester(playButton),
          )
          Spacer(Modifier.width(10.dp))
          Text(
            "${clock(position)}",
            style = MaterialTheme.typography.labelMedium.copy(fontFamily = FontFamily.Default),
            color = Palette.scrimForeground.copy(alpha = 0.7f),
          )
          Text(
            " / ${clock(duration)}",
            style = MaterialTheme.typography.labelMedium,
            color = Palette.scrimForeground.copy(alpha = 0.5f),
          )
          Spacer(Modifier.weight(1f))
          // Menus.tsx: the audio and subtitle menus open from the web's icon buttons.
          if ((f?.audio?.size ?: 0) > 1)
            IconControl(
              Lucide.AudioLines,
              stringResource(R.string.audio),
              selected = menu == "audio",
              onClick = {
                menu = if (menu == "audio") null else "audio"
                page = "tracks"
                wake()
              },
            )
          if (!f?.subtitles.isNullOrEmpty()) {
            Spacer(Modifier.width(6.dp))
            IconControl(
              Lucide.Captions,
              stringResource(R.string.subtitles),
              selected = menu == "subs",
              onClick = {
                menu = if (menu == "subs") null else "subs"
                page = "tracks"
                wake()
              },
            )
          }
        }
      }
    }

    // Menus.tsx: one glass card above the controls whose pages replace each other —
    // the track list, the style summary, one list per attribute, the timing nudge.
    if (menu != null && f != null) {
      val rows: List<MenuRow> =
        if (menu == "audio")
          listOf(MenuRow.Label(stringResource(R.string.audio))) +
            f.audio.map { a ->
              val (name, detail) = audioLabel(a)
              MenuRow.Choice(name, detail, on = a.index == audioIdx) {
                audioIdx = a.index
                position = player.currentPosition / 1000.0
                // Direct play switches in the player — the extractor lists audio tracks in the
                // file's order, as ffprobe does; the remux is told which track to carry.
                source =
                  when (val s = source) {
                    is Source.Hls -> s.copy(audio = a.index)
                    else -> {
                      val group =
                        player.currentTracks.groups
                          .filter { it.type == C.TRACK_TYPE_AUDIO }
                          .getOrNull(f.audio.indexOf(a))
                          ?.mediaTrackGroup
                      if (group != null)
                        player.trackSelectionParameters =
                          player.trackSelectionParameters
                            .buildUpon()
                            .setOverrideForType(TrackSelectionOverride(group, 0))
                            .build()
                      s
                    }
                  }
                menu = null
              }
            }
        else
          subtitleRows(
            page = page,
            go = { page = it },
            file = f,
            sub = subId,
            offered = if (allSubs) f.subtitles else preferred(f, languages),
            all = allSubs,
            onPick = {
              subId = it
              menu = null
            },
            onShowAll = { allSubs = true },
            style = subStyle,
            hdr = hdr,
            setStyle = setStyle,
            auto = auto,
            rate = track?.timing?.rate ?: 1.0,
            manual = manual,
            setManual = { seconds ->
              val id = subId ?: return@subtitleRows
              val rounded = Math.round(seconds * 1000) / 1000.0
              nudged = nudged + (id to rounded)
              scope.launch { daemon.put("/media/$imdbId/$key/subs/$id/offset", """{"seconds":$rounded}""") }
            },
          )
      Menu(rows, page, Modifier.align(Alignment.BottomEnd).padding(end = PageX, bottom = 72.dp))
    }
  }
}

private fun GraphicsLayerScope.chromeDrift(t: Float, origin: TransformOrigin, direction: Int) {
  translationY = direction * 8.dp.toPx() * (1 - t)
  scaleX = 0.98f + 0.02f * t
  scaleY = scaleX
  transformOrigin = origin
}

private suspend fun report(
  daemon: Daemon,
  imdbId: String,
  key: String,
  file: MediaFile?,
  position: Double,
  duration: Double,
  trace: String?,
) {
  if (file != null && creditsAt(file.skips, position) != null) daemon.markWatched(imdbId, key, trace)
  else daemon.report(imdbId, key, position, duration.takeIf { it > 0 }, trace)
}

// labels.ts / subtitles.ts: what a menu row says — a name and a muted detail.
private val CODEC =
  mapOf(
    "eac3" to "E-AC-3",
    "ac3" to "AC-3",
    "truehd" to "TrueHD",
    "opus" to "Opus",
    "hevc" to "HEVC",
    "h264" to "H.264",
    "vp9" to "VP9",
  )

private fun channels(n: Int?) =
  when (n) {
    6 -> "5.1"
    8 -> "7.1"
    2 -> "stereo"
    1 -> "mono"
    null,
    0 -> null
    else -> "${n}ch"
  }

@Composable
private fun audioLabel(a: io.github.elsmr.skoop.wire.Stream): Pair<String, String?> =
  (a.lang?.let(::language) ?: a.title ?: stringResource(R.string.audio)) to
    listOfNotNull(CODEC[a.codec] ?: a.codec.uppercase(), channels(a.channels)).joinToString(" ")

private val FORMAT =
  mapOf(
    "subrip" to "SRT",
    "srt" to "SRT",
    "ass" to "ASS",
    "ssa" to "SSA",
    "mov_text" to "MP4",
    "webvtt" to "VTT",
    "vtt" to "VTT",
    "text" to "TXT",
    PGS to "PGS",
  )

// The language (with SDH / forced) names a track; release-group titles repeat that or
// say nothing, so they show only without a language. The format only when two rows
// would otherwise read the same.
@Composable
private fun trackLabel(t: SubtitleTrack, among: List<SubtitleTrack>): Pair<String, String?> {
  val fallback = stringResource(R.string.subtitles)
  val forced = stringResource(R.string.forced)
  val name = { x: SubtitleTrack ->
    listOfNotNull(
        x.lang?.let(::language) ?: x.title ?: fallback,
        if (x.sdh) "SDH" else null,
        if (x.forced) forced else null,
      )
      .distinct()
      .joinToString(" · ")
  }
  val n = name(t)
  val twins = among.count { name(it) == n } > 1
  return n to if (twins) (FORMAT[t.codec] ?: t.codec.uppercase()) + (t.title?.let { " · $it" } ?: "") else null
}

// Tracks in the viewer's languages, best language first.
private fun preferred(file: MediaFile, languages: List<String>): List<SubtitleTrack> =
  file.subtitles
    .map { it to languages.indexOf(it.lang?.let(::iso3) ?: "") }
    .filter { it.second >= 0 }
    .sortedBy { it.second }
    .map { it.first }

private sealed interface MenuRow {
  data class Label(val text: String, val muted: Boolean = false) : MenuRow

  data object Separator : MenuRow

  // A pick with a check on the chosen one; `stay` keeps the menu open, for rows whose effect shows behind it.
  data class Choice(
    val name: String,
    val detail: String? = null,
    val on: Boolean,
    val swatch: Color? = null,
    val pick: () -> Unit,
  ) : MenuRow

  // Drills into a page, the current value on the right.
  data class Link(val label: String, val value: String, val swatch: Color? = null, val open: () -> Unit) : MenuRow

  data class Back(val label: String, val open: () -> Unit) : MenuRow

  data class Action(
    val label: String,
    val detail: String? = null,
    val icon: androidx.compose.ui.graphics.vector.ImageVector? = null,
    val enabled: Boolean = true,
    val run: () -> Unit,
  ) : MenuRow
}

private const val OFFSET_STEP = 0.1

private fun signed(s: Double) =
  (if (s > 0) "+" else if (s < 0) "\u2212" else "") + "%.1f s".format(java.util.Locale.ROOT, Math.abs(s))

private fun percent(v: Float) = "${Math.round(v * 100)}%"

// The ratios the daemon tries, named by the framerates behind them.
private val FPS =
  listOf(
    23.976 / 24 to "24 → 23.976 fps",
    24 / 23.976 to "23.976 → 24 fps",
    23.976 / 25 to "25 → 23.976 fps",
    25 / 23.976 to "23.976 → 25 fps",
    24.0 / 25 to "25 → 24 fps",
    25.0 / 24 to "24 → 25 fps",
  )

private fun rateLabel(rate: Double) =
  FPS.firstOrNull { Math.abs(it.first - rate) < 1e-6 }?.second ?: "×%.4f".format(java.util.Locale.ROOT, rate)

// Pages of the subtitle menu (Menus.tsx SubtitleMenu): tracks, then style and timing.
// Edits go to the range in effect (SDR or HDR), so the picture shows the result.
@Composable
private fun subtitleRows(
  page: String,
  go: (String) -> Unit,
  file: MediaFile,
  sub: String?,
  offered: List<SubtitleTrack>,
  all: Boolean,
  onPick: (String?) -> Unit,
  onShowAll: () -> Unit,
  style: SubtitleStyle,
  hdr: Boolean,
  setStyle: (SubtitleStyle) -> Unit,
  auto: Double,
  rate: Double,
  manual: Double,
  setManual: (Double) -> Unit,
): List<MenuRow> {
  val preset = presetOf(style, hdr)
  val presetNames = PRESET_NAMES.mapValues { stringResource(it.value) }
  val colourNames = COLOUR_NAMES.mapValues { stringResource(it.value) }
  val edgeNames = EDGE_NAMES.mapValues { stringResource(it.value) }
  val backdropNames = BACKDROP_NAMES.mapValues { stringResource(it.value) }
  val presetName = preset?.let { presetNames.getValue(it) } ?: stringResource(R.string.custom)
  // Until the viewer nudges it, the track runs as the daemon timed it.
  val offset = Math.round((auto + manual) * 1000) / 1000.0
  val timing =
    if (manual != 0.0) signed(offset)
    else if (offset == 0.0) stringResource(R.string.auto) else "${signed(offset)} · ${stringResource(R.string.auto)}"
  val titles =
    mapOf(
      "style" to R.string.style,
      "preset" to R.string.preset,
      "size" to R.string.size,
      "color" to R.string.colour,
      "opacity" to R.string.brightness,
      "edge" to R.string.edge,
      "background" to R.string.background,
    )
  fun <V> radios(options: List<V>, current: V, name: (V) -> String, swatch: ((V) -> Color)? = null, set: (V) -> Unit) =
    options.map { v ->
      MenuRow.Choice(name(v), on = v == current, swatch = swatch?.invoke(v)) { set(v) }
    }
  return when (page) {
    "tracks" ->
      listOf(
        MenuRow.Label(stringResource(R.string.subtitles)),
        MenuRow.Choice(stringResource(R.string.off), on = sub == null) { onPick(null) },
      ) +
        offered.map { t ->
          val (n, d) = trackLabel(t, offered)
          MenuRow.Choice(n, d, on = sub == t.id) { onPick(t.id) }
        } +
        listOfNotNull(
          if (!all && offered.size < file.subtitles.size)
            MenuRow.Action(stringResource(R.string.all_languages, file.subtitles.size), run = onShowAll)
          else null,
        ) +
        listOf(MenuRow.Separator, MenuRow.Link(stringResource(R.string.style), presetName) { go("style") }) +
        listOfNotNull(if (sub != null) MenuRow.Link(stringResource(R.string.timing), timing) { go("offset") } else null)
    "offset" ->
      listOf(
        MenuRow.Back("${stringResource(R.string.timing)} · $timing") { go("tracks") },
        MenuRow.Action(stringResource(R.string.show_earlier), "−${Math.round(OFFSET_STEP * 1000)} ms", MinusIcon) {
          setManual(manual - OFFSET_STEP)
        },
        MenuRow.Action(stringResource(R.string.show_later), "+${Math.round(OFFSET_STEP * 1000)} ms", PlusIcon) {
          setManual(manual + OFFSET_STEP)
        },
      ) +
        listOfNotNull(
          if (auto != 0.0 || rate != 1.0)
            MenuRow.Label(
              listOfNotNull(
                  if (rate != 1.0) rateLabel(rate) else null,
                  if (manual != 0.0) stringResource(R.string.timing_auto_you, signed(auto), signed(manual)) else null,
                )
                .joinToString(" · "),
              muted = true,
            )
          else null,
          MenuRow.Separator,
          MenuRow.Action(
            stringResource(if (auto != 0.0 || rate != 1.0) R.string.reset_to_auto else R.string.reset),
            enabled = manual != 0.0,
          ) {
            setManual(0.0)
          },
        )
    "style" ->
      listOf(
        MenuRow.Back(if (hdr) "${stringResource(R.string.style)} · HDR" else stringResource(R.string.style)) {
          go("tracks")
        },
        MenuRow.Link(stringResource(R.string.preset), presetName) { go("preset") },
        MenuRow.Separator,
        MenuRow.Link(
          stringResource(R.string.size),
          SUBTITLE_SIZES.firstOrNull { it.first == style.size }?.second ?: percent(style.size),
        ) {
          go("size")
        },
        MenuRow.Link(
          stringResource(R.string.colour),
          colourNames[style.color] ?: "#%06X".format(style.color.toArgb() and 0xFFFFFF),
          style.color,
        ) {
          go("color")
        },
        MenuRow.Link(stringResource(R.string.edge), edgeNames.getValue(style.edge)) { go("edge") },
        MenuRow.Link(stringResource(R.string.background), backdropNames.getValue(style.background)) {
          go("background")
        },
        MenuRow.Link(stringResource(R.string.brightness), percent(style.opacity)) { go("opacity") },
      )
    else ->
      listOf(MenuRow.Back(stringResource(titles.getValue(page))) { go("style") }) +
        when (page) {
          "preset" ->
            SUBTITLE_PRESETS.map { (name, _) ->
              MenuRow.Choice(presetNames.getValue(name), on = preset == name) { setStyle(presetStyle(name, hdr)) }
            }
          "size" ->
            radios(
              SUBTITLE_SIZES.map { it.first },
              style.size,
              { v -> SUBTITLE_SIZES.first { it.first == v }.second },
            ) {
              setStyle(style.copy(size = it))
            }
          "color" ->
            radios(SUBTITLE_COLORS, style.color, { colourNames.getValue(it) }, { it }) {
              setStyle(style.copy(color = it))
            }
          "edge" -> radios(Edge.entries, style.edge, { edgeNames.getValue(it) }) { setStyle(style.copy(edge = it)) }
          "background" ->
            radios(Backdrop.entries, style.background, { backdropNames.getValue(it) }) {
              setStyle(style.copy(background = it))
            }
          else -> radios(SUBTITLE_OPACITIES, style.opacity, ::percent) { setStyle(style.copy(opacity = it)) }
        }
  }
}

// dropdown-menu.tsx: rounded-md border bg-popover/80 glass, rows rounded-sm with the
// check on the left and bg-accent when focused. A new page lands focus on its first
// row (the chosen one on a list of choices) so the arrows keep working.
@Composable
private fun Menu(rows: List<MenuRow>, page: String, modifier: Modifier = Modifier) {
  val first = remember { FocusRequester() }
  LaunchedEffect(page) { runCatching { first.requestFocus() } }
  val target =
    rows.indexOfFirst { it is MenuRow.Choice && it.on }.takeIf { it >= 0 }
      ?: rows.indexOfFirst { it !is MenuRow.Label && it !is MenuRow.Separator }
  val muted = Palette.mutedForeground
  // Focus stays inside, as in a popover: past the last row the arrows do nothing, BACK leaves.
  Column(
    modifier
      .width(320.dp)
      .focusProperties { onExit = { cancelFocusChange() } }
      .focusGroup()
      .clip(MaterialTheme.shapes.small)
      .background(Palette.card.copy(alpha = 0.8f))
      .border(1.dp, Palette.border, MaterialTheme.shapes.small)
      .padding(4.dp),
  ) {
    rows.forEachIndexed { i, row ->
      val focus = if (i == target) Modifier.focusRequester(first) else Modifier
      when (row) {
        is MenuRow.Label ->
          Text(
            dots(row.text),
            style = if (row.muted) MaterialTheme.typography.labelSmall else MaterialTheme.typography.labelLarge,
            color = if (row.muted) muted else Palette.foreground,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
          )
        MenuRow.Separator ->
          Spacer(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(1.dp).background(Palette.border))
        is MenuRow.Choice ->
          MenuItem(row.pick, focus) {
            Box(Modifier.size(16.dp), contentAlignment = Alignment.Center) {
              if (row.on) Icon(Lucide.Check, contentDescription = null, modifier = Modifier.size(16.dp))
            }
            Spacer(Modifier.width(8.dp))
            if (row.swatch != null) {
              Swatch(row.swatch)
              Spacer(Modifier.width(8.dp))
            }
            Text(
              dots(row.name),
              style = MaterialTheme.typography.labelLarge,
              modifier = Modifier.weight(1f),
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
            if (row.detail != null)
              Text(
                dots(row.detail),
                style = MaterialTheme.typography.labelSmall,
                color = muted,
                modifier = Modifier.padding(start = 16.dp),
              )
          }
        is MenuRow.Link ->
          MenuItem(row.open, focus) {
            Text(dots(row.label), style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
            if (row.swatch != null) {
              Swatch(row.swatch)
              Spacer(Modifier.width(6.dp))
            }
            Text(dots(row.value), style = MaterialTheme.typography.labelSmall, color = muted)
            Spacer(Modifier.width(4.dp))
            Icon(ChevronRight, contentDescription = null, tint = muted, modifier = Modifier.size(16.dp))
          }
        is MenuRow.Back -> {
          MenuItem(row.open, focus) {
            Icon(ChevronLeft, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
            Text(dots(row.label), style = MaterialTheme.typography.labelLarge)
          }
          Spacer(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(1.dp).background(Palette.border))
        }
        is MenuRow.Action ->
          MenuItem(row.run, focus.then(if (row.enabled) Modifier else Modifier.alpha(0.5f)), enabled = row.enabled) {
            if (row.icon != null) {
              Icon(row.icon, contentDescription = null, tint = muted, modifier = Modifier.size(16.dp))
              Spacer(Modifier.width(8.dp))
            }
            Text(row.label, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
            if (row.detail != null)
              Text(
                dots(row.detail),
                style = MaterialTheme.typography.labelSmall,
                color = muted,
                modifier = Modifier.padding(start = 16.dp),
              )
          }
      }
    }
  }
}

@Composable
private fun MenuItem(
  onClick: () -> Unit,
  modifier: Modifier,
  enabled: Boolean = true,
  content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit,
) {
  Surface(
    onClick = onClick,
    enabled = enabled,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.extraSmall),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Color.Transparent,
        focusedContainerColor = Palette.accent,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.foreground,
        disabledContainerColor = Color.Transparent,
        disabledContentColor = Palette.foreground,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = modifier.fillMaxWidth(),
  ) {
    Row(
      Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
      verticalAlignment = Alignment.CenterVertically,
      content = content,
    )
  }
}

@Composable
private fun Swatch(color: Color) =
  Box(
    Modifier.size(12.dp)
      .clip(CircleShape)
      .background(color)
      .border(1.dp, Palette.scrim.copy(alpha = 0.2f), CircleShape),
  )

// lucide chevrons, plus and minus (24-unit grid, 2-unit stroke).
private fun stroked(name: String, d: String) =
  androidx.compose.ui.graphics.vector.ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
    .apply {
      addPath(
        androidx.compose.ui.graphics.vector.PathParser().parsePathString(d).toNodes(),
        stroke = androidx.compose.ui.graphics.SolidColor(Color.White),
        strokeLineWidth = 2f,
        strokeLineCap = androidx.compose.ui.graphics.StrokeCap.Round,
        strokeLineJoin = androidx.compose.ui.graphics.StrokeJoin.Round,
      )
    }
    .build()

val ChevronRight = stroked("chevron-right", "m9 18 6-6-6-6")
private val ChevronLeft = stroked("chevron-left", "m15 18-6-6 6-6")
private val PlusIcon = stroked("plus", "M5 12h14M12 5v14")
private val MinusIcon = stroked("minus", "M5 12h14")
