package io.github.elsmr.skoop.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.LocalContentColor
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.player.Skipping
import io.github.elsmr.skoop.player.clock
import io.github.elsmr.skoop.wire.EpisodeView
import io.github.elsmr.skoop.wire.Trickplay
import kotlin.math.abs
import kotlinx.coroutines.delay

// The player's chrome over the picture is white and its shades, whatever the theme.
internal val Wash = Palette.scrimForeground.copy(alpha = 0.12f)
internal val Quiet = Palette.scrimForeground.copy(alpha = 0.7f)
internal val FocusLine = Palette.scrimForeground.copy(alpha = 0.85f)

// How far the bar's own box reaches above its track, and a label above that.
private val BarBox = 28.dp
private val LabelRise = 30.dp

// ---- the frame ---------------------------------------------------------------

// Black under the title and under the bar, each fading with what it carries. Drawn before the
// subtitles, which stand on it.
@Composable
fun Shades(top: () -> Float, bottom: () -> Float) {
  Canvas(Modifier.fillMaxSize()) {
    val above = 130.dp.toPx()
    val below = 190.dp.toPx()
    val black = Palette.scrim
    drawRect(
      Brush.verticalGradient(listOf(black.copy(alpha = 0.7f), Color.Transparent), endY = above),
      size = size.copy(height = above),
      alpha = top(),
    )
    drawRect(
      Brush.verticalGradient(listOf(Color.Transparent, black.copy(alpha = 0.85f)), size.height - below, size.height),
      topLeft = Offset(0f, size.height - below),
      size = size.copy(height = below),
      alpha = bottom(),
    )
  }
}

// What moves as it fades: a short way out of the screen's edge.
private fun Modifier.drift(shown: () -> Float, origin: TransformOrigin, direction: Int) = graphicsLayer {
  val t = shown()
  alpha = t
  translationY = direction * 8.dp.toPx() * (1 - t)
  scaleX = 0.98f + 0.02f * t
  scaleY = scaleX
  transformOrigin = origin
}

// The title, and for a series the episode. No close button: Back leaves.
@Composable
fun Heading(title: String, episode: String?, shown: () -> Float, modifier: Modifier = Modifier) {
  Column(
    modifier.fillMaxWidth().padding(start = PageX, end = PageX, top = 20.dp).drift(shown, TransformOrigin(0f, 0f), -1),
  ) {
    Text(
      title,
      style = MaterialTheme.typography.titleLarge,
      color = Palette.scrimForeground,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
    if (episode != null)
      Text(
        dots(episode),
        style = MaterialTheme.typography.bodyMedium,
        color = Quiet,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
  }
}

// The bar and, under it, the control row.
@Composable
fun Footer(shown: () -> Float, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
  Column(
    modifier
      .fillMaxWidth()
      .padding(start = PageX, end = PageX, bottom = 22.dp)
      .drift(shown, TransformOrigin(0.5f, 1f), 1),
  ) {
    content()
  }
}

// ---- the progress bar --------------------------------------------------------

// The film as one bar: played, buffered, downloaded, and hatched for what is not here yet, with
// the intro and the credits set apart by gaps. A skip grows the dot into a pill that counts it.
// The keys are the player's: the whole remote drives a skip, focused here or not.
@Composable
fun ProgressBar(
  position: Double,
  buffered: Double,
  duration: Double,
  // Seconds that can be played of a file still downloading; null once it is whole.
  front: Double?,
  skipping: Skipping?,
  stretches: List<Pair<Double, Double>>,
  onSeek: (Double) -> Unit,
  modifier: Modifier = Modifier,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val active = focused || skipping != null
  val track by animateFloatAsState(if (active) 6f else 4f, tween(Tokens.Duration.fast), label = "track")
  val share = { t: Double -> if (duration > 0) (t / duration).toFloat().coerceIn(0f, 1f) else 0f }
  // One number places the fill, the dot and the pill, so they move as one thing. The clock ticks
  // every 250 ms; a linear tween of the same length makes them glide between ticks.
  val at by
    animateFloatAsState(
      share(position),
      if (skipping != null) tween(180, easing = Tokens.Easing.out) else tween(250, easing = LinearEasing),
      label = "at",
    )
  val ahead by animateFloatAsState(share(minOf(buffered, front ?: duration)), tween(400), label = "ahead")
  val here by animateFloatAsState(front?.let(share) ?: 1f, tween(250, easing = LinearEasing), label = "here")
  val name = stringResource(R.string.position)
  val state =
    stringResource(R.string.position_of, clock(position), clock(duration)) +
      (front?.let { ", " + stringResource(R.string.downloaded_up_to, clock(it)) } ?: "")
  Box(
    modifier.fillMaxWidth().height(BarBox).focusable(interactionSource = interaction).semantics {
      contentDescription = name
      stateDescription = state
      progressBarRangeInfo = ProgressBarRangeInfo(position.toFloat(), 0f..duration.toFloat().coerceAtLeast(1f))
      setProgress {
        onSeek(it.toDouble())
        true
      }
    },
  ) {
    // Everything here reads its animation while drawing or placing, so the tweens cost redraws,
    // not recompositions, under a playing film.
    Canvas(Modifier.fillMaxSize()) {
      val h = track.dp.toPx()
      val top = (size.height - h) / 2
      val white = Palette.scrimForeground
      val period = 4.dp.toPx() / 1.4142f
      val hatch =
        Brush.linearGradient(
          0f to white.copy(alpha = 0.4f),
          0.375f to white.copy(alpha = 0.4f),
          0.375f to Color.Transparent,
          1f to Color.Transparent,
          start = Offset.Zero,
          end = Offset(period, period),
          tileMode = TileMode.Repeated,
        )
      stretches.forEach { (a, b) ->
        val left = share(a) * size.width
        val right = (share(b) * size.width - if (b < duration) 2.dp.toPx() else 0f).coerceAtLeast(left + 1f)
        clipPath(Path().apply { addRoundRect(RoundRect(left, top, right, top + h, CornerRadius(h / 2))) }) {
          fun fill(to: Float, color: Color) =
            drawRect(color, Offset(left, top), Size((to * size.width - left).coerceAtLeast(0f), h))
          if (front != null) {
            val from = maxOf(left, here * size.width)
            drawRect(hatch, Offset(from, top), Size((right - from).coerceAtLeast(0f), h))
          }
          fill(here, white.copy(alpha = 0.28f))
          fill(ahead, white.copy(alpha = 0.35f))
          fill(at, white)
        }
      }
    }
    // Skips stop where the download has got to, and say so.
    if (skipping != null && front != null && skipping.at > front - 10)
      Text(
        stringResource(R.string.downloaded_up_to_here),
        style = MaterialTheme.typography.labelLarge,
        color = Palette.scrimForeground,
        modifier = Modifier.following({ at }, rise = LabelRise).clearAndSetSemantics {},
      )
    Knob(skipping, { at }, focused)
  }
}

// Centred on the bar's `at` with its sides kept within the bar's ends, except at its `rest`ing
// width: the dot itself reaches both ends, and a pill growing out of it there does not jump.
private fun Modifier.following(at: () -> Float, rest: Dp = 0.dp, rise: Dp = 0.dp) = layout { measurable, constraints ->
  val p = measurable.measure(Constraints())
  layout(constraints.maxWidth, constraints.maxHeight) {
    val grown = if (rest > 0.dp) ((p.width - rest.toPx()) / rest.toPx()).coerceIn(0f, 1f) else 1f
    val half = p.width / 2f * grown
    val centre = (at() * constraints.maxWidth).coerceIn(half, constraints.maxWidth - half)
    val y = if (rise > 0.dp) -p.height - 6.dp.roundToPx() else (constraints.maxHeight - p.height) / 2
    p.place((centre - p.width / 2f).toInt(), y)
  }
}

@Composable
private fun Knob(skipping: Skipping?, at: () -> Float, focused: Boolean) {
  val moved = skipping != null && skipping.seconds != 0
  val label = if (moved) skipping.label else ""
  val grow = if (moved) minOf(1f, abs(skipping.seconds) / 120f) else 0f
  val pop = spring<Dp>(dampingRatio = 0.7f, stiffness = 500f)
  val width by animateDpAsState(if (moved) (label.length * (8 + grow) + 18).dp else 14.dp, pop, label = "width")
  val height by animateDpAsState(if (moved) (26 + 8 * grow).dp else 14.dp, pop, label = "height")
  val here by
    animateFloatAsState(if (focused || skipping != null) 1f else 0f, tween(Tokens.Duration.fast), label = "here")
  // A press that moves pulses; one that cannot move further nudges sideways.
  val pulse = remember { Animatable(1f) }
  val nudge = remember { Animatable(0f) }
  LaunchedEffect(skipping?.presses) {
    val s = skipping ?: return@LaunchedEffect
    if (s.stuck)
      nudge.animateTo(
        0f,
        keyframes {
          durationMillis = 220
          5f * s.dir at 73
          -3f * s.dir at 147
        },
      )
    else
      pulse.animateTo(
        1f,
        keyframes {
          durationMillis = 220
          1.14f at 110
        },
      )
  }
  Box(
    Modifier.following(at, rest = 14.dp)
      .graphicsLayer {
        scaleX = here * pulse.value
        scaleY = scaleX
        translationX = nudge.value.dp.toPx()
      }
      .drawBehind {
        if (focused && !moved)
          drawCircle(Palette.scrimForeground.copy(alpha = 0.28f), radius = size.minDimension / 2 + 5.dp.toPx())
      }
      .size(width, height)
      .shadow(4.dp, CircleShape)
      .clip(CircleShape)
      .background(Palette.scrimForeground),
    contentAlignment = Alignment.Center,
  ) {
    if (moved) Roll(label, skipping.dir, (13 + 2 * grow).sp)
  }
}

// Each character is its own column, counted from the right, so only what changed rolls: up going
// forward, down going back.
@Composable
private fun Roll(text: String, dir: Int, size: TextUnit) {
  Row(Modifier.clearAndSetSemantics {}) {
    text.forEachIndexed { i, c ->
      key(text.length - i) {
        AnimatedContent(
          c,
          transitionSpec = {
            (slideInVertically(spring(0.75f, 550f)) { (it * 0.9f * dir).toInt() } + fadeIn(tween(120))) togetherWith
              (slideOutVertically(spring(0.75f, 550f)) { (it * -0.9f * dir).toInt() } + fadeOut(tween(120))) using
              SizeTransform(clip = false)
          },
          label = "digit",
        ) {
          Text(
            "$it",
            style = MaterialTheme.typography.labelLarge.copy(fontSize = size, fontWeight = FontWeight.SemiBold),
            color = Palette.scrim,
            maxLines = 1,
          )
        }
      }
    }
  }
}

// What a skip adds up to, for a screen reader: the pill itself is only drawn.
@Composable
fun SkipSpoken(skipping: Skipping?) {
  val n = skipping?.seconds ?: 0
  val said =
    if (n == 0) ""
    else pluralStringResource(if (n > 0) R.plurals.forward_seconds else R.plurals.back_seconds, abs(n), abs(n))
  Box(
    Modifier.size(1.dp).semantics {
      liveRegion = LiveRegionMode.Polite
      contentDescription = said
    },
  )
}

// The matching trickplay cell over the whole picture, while a skip waits for the frame itself.
@Composable
fun Stopgap(path: (Int) -> String, tp: Trickplay, position: Double, show: Boolean, daemon: Daemon) {
  val cell = (position / tp.interval).toInt()
  val url = path(cell / (tp.cols * tp.rows))
  var sheet by remember(url) { mutableStateOf<android.graphics.Bitmap?>(null) }
  LaunchedEffect(url) {
    val r = daemon.bytes(url)
    if (r is Outcome.Ok) sheet = android.graphics.BitmapFactory.decodeByteArray(r.value, 0, r.value.size)
  }
  val s = sheet ?: return
  if (!show) return
  val idx = cell % (tp.cols * tp.rows)
  val from = IntSize(s.width / tp.cols, s.height / tp.rows)
  Canvas(Modifier.fillMaxSize()) {
    drawRect(Palette.scrim)
    val k = minOf(size.width / from.width, size.height / from.height)
    val to = IntSize((from.width * k).toInt(), (from.height * k).toInt())
    drawImage(
      s.asImageBitmap(),
      srcOffset = IntOffset((idx % tp.cols) * from.width, (idx / tp.cols) * from.height),
      srcSize = from,
      dstOffset = IntOffset(((size.width - to.width) / 2).toInt(), ((size.height - to.height) / 2).toInt()),
      dstSize = to,
    )
  }
}

// ---- the control row ---------------------------------------------------------

// ←/→ move along it and stop at its ends; the way up is the player's.
@Composable
fun ControlRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
  Row(
    modifier.focusProperties { onExit = { if (requestedFocusDirection in Arrows) cancelFocusChange() } }.focusGroup(),
    horizontalArrangement = Arrangement.spacedBy(4.dp),
    verticalAlignment = Alignment.CenterVertically,
    content = content,
  )
}

// A round button of the row. Focused it turns white and says what it is, above the bar.
@Composable
fun IconControl(
  icon: ImageVector,
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  selected: Boolean = false,
  // Drawn under the icon: subtitles are on.
  mark: Boolean = false,
  labelled: Boolean = true,
  align: Alignment.Horizontal = Alignment.CenterHorizontally,
  tip: (@Composable () -> Unit)? = null,
) {
  RowControl(label, onClick, modifier, CircleShape, selected, labelled, align, tip) {
    Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) {
      Icon(icon, contentDescription = null, modifier = Modifier.size(20.dp))
      if (mark)
        Box(
          Modifier.align(Alignment.BottomCenter)
            .padding(bottom = 5.dp)
            .size(14.dp, 2.dp)
            .background(LocalContentColor.current, CircleShape),
        )
    }
  }
}

// The clock: OK switches the total for the time left.
@Composable
fun TimeControl(
  position: Double,
  duration: Double,
  left: Boolean,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  labelled: Boolean = true,
) {
  RowControl(
    stringResource(if (left) R.string.show_total_time else R.string.show_time_left),
    onClick,
    modifier,
    MaterialTheme.shapes.extraSmall,
    labelled = labelled,
    align = Alignment.Start,
    said = "${clock(position)} / ${clock(duration)}",
  ) {
    val color = LocalContentColor.current
    Row(Modifier.padding(horizontal = 6.dp, vertical = 4.dp)) {
      Text(clock(position), style = MaterialTheme.typography.labelLarge, color = color.copy(alpha = 1f))
      Text(
        if (left) " \u2212${clock((duration - position).coerceAtLeast(0.0))}" else " / ${clock(duration)}",
        style = MaterialTheme.typography.labelLarge,
        color = color.copy(alpha = 0.7f),
      )
    }
  }
}

@Composable
private fun RowControl(
  label: String,
  onClick: () -> Unit,
  modifier: Modifier,
  shape: Shape,
  selected: Boolean = false,
  labelled: Boolean = true,
  align: Alignment.Horizontal = Alignment.CenterHorizontally,
  tip: (@Composable () -> Unit)? = null,
  said: String? = null,
  content: @Composable () -> Unit,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  Box {
    Surface(
      onClick = onClick,
      interactionSource = interaction,
      shape = ClickableSurfaceDefaults.shape(shape),
      colors =
        ClickableSurfaceDefaults.colors(
          containerColor = if (selected) Wash else Color.Transparent,
          focusedContainerColor = Palette.scrimForeground,
          contentColor = if (selected) Palette.scrimForeground else Quiet,
          focusedContentColor = Palette.scrim,
        ),
      scale = ClickableSurfaceDefaults.scale(focusedScale = 1.08f),
      modifier = modifier,
    ) {
      // Named from the inside, where the surface that has the focus and the click takes it up.
      Box(
        Modifier.clearAndSetSemantics {
          contentDescription = label
          if (said != null) stateDescription = said
        },
      ) {
        content()
      }
    }
    AnimatedVisibility(
      focused && labelled,
      enter = fadeIn(tween(Tokens.Duration.fast)),
      exit = fadeOut(tween(Tokens.Duration.fast)),
    ) {
      Box(
        Modifier.layout { measurable, _ ->
            val p = measurable.measure(Constraints())
            layout(0, 0) {
              val x =
                when (align) {
                  Alignment.Start -> 0
                  Alignment.End -> 36.dp.roundToPx() - p.width
                  else -> (36.dp.roundToPx() - p.width) / 2
                }
              p.place(x, -p.height - LabelRise.roundToPx())
            }
          }
          .clearAndSetSemantics {}
          .background(Palette.card.copy(alpha = 0.92f), MaterialTheme.shapes.extraSmall)
          .padding(horizontal = 9.dp, vertical = 5.dp),
      ) {
        if (tip != null) tip()
        else Text(label, style = MaterialTheme.typography.labelLarge, color = Palette.scrimForeground, maxLines = 1)
      }
    }
  }
}

// Next episode's label: what it is before it is played.
@Composable
fun NextTip(e: EpisodeView?, note: String?, url: (String) -> String) {
  Row(
    Modifier.padding(vertical = 3.dp),
    horizontalArrangement = Arrangement.spacedBy(10.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (e?.still != null)
      AsyncImage(
        model = url(e.still),
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = Modifier.size(80.dp, 45.dp).clip(MaterialTheme.shapes.extraSmall),
      )
    Column {
      Text(stringResource(R.string.next_episode), style = MaterialTheme.typography.labelLarge, color = Quiet)
      if (e != null)
        Text(
          "${e.episode}. ${e.title ?: episodeLabel(e.key)}",
          style = MaterialTheme.typography.labelLarge,
          color = Palette.scrimForeground,
          maxLines = 1,
        )
      if (note != null) Text(note, style = MaterialTheme.typography.labelMedium, color = Quiet)
    }
  }
}

// ---- over the picture --------------------------------------------------------

// Paused: a real button in the middle, where the remote goes when OK pauses.
@Composable
fun CentrePlay(paused: Boolean, position: Double, onClick: () -> Unit, focus: Modifier, modifier: Modifier = Modifier) {
  AnimatedVisibility(
    paused,
    modifier,
    enter = fadeIn(tween(Tokens.Duration.base)) + scaleIn(tween(Tokens.Duration.base), 0.8f),
    exit = fadeOut(tween(Tokens.Duration.base)) + scaleOut(tween(Tokens.Duration.base), 1.3f),
  ) {
    val label = stringResource(R.string.play_from, clock(position))
    Surface(
      onClick = onClick,
      shape = ClickableSurfaceDefaults.shape(CircleShape),
      colors =
        ClickableSurfaceDefaults.colors(
          containerColor = Palette.scrim.copy(alpha = 0.45f),
          focusedContainerColor = Palette.scrim.copy(alpha = 0.45f),
          contentColor = Palette.scrimForeground,
          focusedContentColor = Palette.scrimForeground,
        ),
      border =
        ClickableSurfaceDefaults.border(
          border = Border(BorderStroke(1.dp, Wash), shape = CircleShape),
          focusedBorder = Border(BorderStroke(2.dp, FocusLine), shape = CircleShape),
        ),
      scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
      modifier = focus,
    ) {
      Box(Modifier.size(80.dp).semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Icon(PlayFilled, contentDescription = null, modifier = Modifier.size(36.dp))
      }
    }
  }
}

// Playing again pops in the middle and fades as it grows; pausing needs none, as the button
// arrives in the same place. Tint and border only: nothing frosts a SurfaceView.
@Composable
fun PlayFlash(played: Int, modifier: Modifier = Modifier) {
  if (played == 0) return
  key(played) {
    val t = remember { Animatable(0f) }
    LaunchedEffect(Unit) { t.animateTo(1f, tween(Tokens.Duration.flash, easing = Tokens.Easing.out)) }
    if (t.value < 1f)
      Box(
        modifier
          .graphicsLayer {
            alpha = 0.9f * (1 - t.value)
            scaleX = 0.8f + 0.6f * t.value
            scaleY = scaleX
          }
          .size(80.dp)
          .background(Palette.scrim.copy(alpha = 0.45f), CircleShape)
          .border(1.dp, Wash, CircleShape),
        contentAlignment = Alignment.Center,
      ) {
        Icon(
          PlayFilled,
          contentDescription = null,
          tint = Palette.scrimForeground,
          modifier = Modifier.size(36.dp),
        )
      }
  }
}

// Skip intro, and in the credits Watch credits beside Next episode: dark glass above the bar.
@Composable
fun Chip(
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  icon: ImageVector? = null,
  // The share of a countdown that has run, drawn as the chip filling up.
  fill: Float? = null,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val shape = MaterialTheme.shapes.small
  Surface(
    onClick = onClick,
    interactionSource = interaction,
    shape = ClickableSurfaceDefaults.shape(shape),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Color.Transparent,
        focusedContainerColor = Color.Transparent,
        contentColor = Palette.scrimForeground,
        focusedContentColor = Palette.scrimForeground,
      ),
    border =
      ClickableSurfaceDefaults.border(
        border = if (icon == null) Border.None else Border(BorderStroke(1.dp, Wash), shape = shape),
        focusedBorder = Border(BorderStroke(2.dp, FocusLine), shape = shape),
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = modifier,
  ) {
    Row(
      Modifier.background(Palette.scrim.copy(alpha = if (focused) 0.75f else 0.55f))
        .drawBehind {
          if (fill != null)
            drawRect(Palette.scrimForeground.copy(alpha = 0.25f), size = size.copy(width = size.width * fill))
        }
        .padding(horizontal = 14.dp, vertical = 9.dp),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      if (icon != null) Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
      Text(label, style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp))
    }
  }
}

// Netflix's pair in the credits: Next episode fills as its clock runs, which holds while paused
// and stops for good once focus leaves it; how many are left in the season only once that is few.
@Composable
fun NextUp(
  seasonLeft: Int,
  seconds: Int?,
  paused: Boolean,
  dismiss: String,
  focus: Modifier,
  onPlay: () -> Unit,
  onCancel: () -> Unit,
  modifier: Modifier = Modifier,
) {
  var remaining by remember(seconds != null) { mutableStateOf(seconds) }
  // It takes focus as it appears, so only a loss after that is the viewer moving away.
  var held by remember { mutableStateOf(false) }
  LaunchedEffect(remaining, paused) {
    val l = remaining ?: return@LaunchedEffect
    if (paused) return@LaunchedEffect
    if (l <= 0) {
      onPlay()
      return@LaunchedEffect
    }
    delay(1000)
    remaining = l - 1
  }
  // Aimed at the next tick while running, so the fill is full when the clock reaches zero.
  val fill by
    animateFloatAsState(
      seconds?.let { s -> remaining?.let { l -> (s - l + if (paused) 0 else 1).toFloat() / s } } ?: 0f,
      tween(1000, easing = LinearEasing),
      label = "fill",
    )
  Column(modifier, horizontalAlignment = Alignment.End) {
    Row(
      Modifier.focusProperties { onExit = { if (requestedFocusDirection in Arrows) cancelFocusChange() } }.focusGroup(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Chip(dismiss, onCancel)
      Chip(
        stringResource(R.string.next_episode),
        onPlay,
        focus.onFocusChanged { if (it.isFocused) held = true else if (held) remaining = null },
        icon = PlayFilled,
        fill = fill.takeIf { seconds != null },
      )
    }
    if (seasonLeft in 1..3) {
      Spacer(Modifier.height(6.dp))
      Text(
        pluralStringResource(R.plurals.n_left_in_season, seasonLeft, seasonLeft),
        style = MaterialTheme.typography.labelSmall,
        color = Quiet,
      )
    }
  }
}
