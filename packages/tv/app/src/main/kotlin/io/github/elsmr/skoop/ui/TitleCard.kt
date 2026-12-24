package io.github.elsmr.skoop.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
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
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.relocation.BringIntoViewResponder
import androidx.compose.foundation.relocation.bringIntoViewResponder
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.LoaderCircle
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.TriangleAlert
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Progress
import io.github.elsmr.skoop.net.partway
import io.github.elsmr.skoop.net.progressOf
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.targetKey
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.wire.LibraryRow
import io.github.elsmr.skoop.wire.Snapshot
import io.github.elsmr.skoop.wire.WatchState
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

// Four and a bit across at 960 dp between the overscan margins, so the fifth
// card is visibly cut off and reads as "there is more".
val CardWidth = 190.dp
val CardGap = 24.dp
private const val GROW = 1.1f
// How far a focused card reaches past its slot on each side.
val Growth = CardWidth * (GROW - 1) / 2
val CardHeight = CardWidth * 9 / 16
// The gap is measured from the unscaled card; the grown one reaches ~5 dp into it.
private val Caption = 60.dp
private val CaptionGap = 16.dp
// The glyphs' side bearing sets the text in from the card's edge; this pulls the ink back onto it.
private val CaptionNudge = (-2).dp
private val BadgeSink = 1.dp
private val RingGap = 3.dp
private val RingStroke = 2.dp
// MaterialTheme.shapes.medium, which the Poster clips to; the ring's radius follows it.
private val CardRadius = 10.dp
// The focused title's one pass along itself: a wait so the eye lands first, the pace, and the
// pause on its end before it fades back to the start.
private const val GlideDelay = Tokens.Duration.glideDelay.toLong()
private val GlideSpeed = 30.dp
private const val GlideHold = Tokens.Duration.glideHold.toLong()

// What a card hands over as it opens: where it sat on screen and what it showed,
// for the zoom that carries the eye into the page.
data class Hero(val imdbId: String, val title: String, val art: String?, val bounds: Rect)

// The Android TV home's landscape tile: the backdrop, dimmed until focused, then
// grown about its centre behind a slow white pulse, with the title and facts fading
// in underneath. Only the active card carries text; on a wall of them the captions
// would be the wall. Progress along the bottom edge when the
// file is partway; what is still on its way is greyed out, and says so in a pill
// when focused. Long press is the ⋯ menu.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TitleCard(
  t: LibraryRow,
  watch: WatchState?,
  snap: Snapshot? = null,
  ratings: List<String>?,
  onOpen: (Hero) -> Unit,
  onMenu: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
  caption: Boolean = true,
  resume: Boolean = false,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val pressed by interaction.collectIsPressedAsState()
  var coords by remember { mutableStateOf<LayoutCoordinates?>(null) }
  val key = targetKey(t, watch)
  val mark = watch?.partway(t.imdbId, key)
  val progress = remember(t.imdbId, snap) { progressOf(t, snap) }
  val item = t.item
  val art = (item?.thumb ?: item?.backdrop ?: item?.poster)?.let(LocalDaemon.current::url)

  // All read in the draw phase, never in composition: a pulse read here would
  // recompose every card on screen on every frame.
  // Pressing sinks the grown card back to rest, like a key going down.
  val scale by animateFloatAsState(if (focused && !pressed) GROW else 1f, label = "grow")
  val dim by animateFloatAsState(if (focused) 0f else 0.3f, label = "dim")
  val fade =
    animateFloatAsState(if (focused) 1f else 0f, spring(stiffness = Spring.StiffnessMediumLow), label = "caption")
  val text by fade
  // Laying out every card's caption, invisible at rest, was most of the cost of composing a
  // page, long enough to hitch a page change; only the card fading in or out has one.
  val captioned by remember { derivedStateOf { fade.value > 0f } }
  val pulse =
    if (focused)
      rememberInfiniteTransition(label = "ring")
        .animateFloat(
          0.35f,
          0.85f,
          // Eased out on the way up and so, reversed, eased in on the way down: the ring
          // lingers at its brightest and turns quickly at its dimmest.
          infiniteRepeatable(tween(1800, easing = FastOutSlowInEasing), RepeatMode.Reverse),
          label = "pulse",
        )
    else null

  // The rows scroll to the card's slot, not the bounds focus asks for: those are taken
  // mid-growth, through the scale, so a pin working from them lands off by part of it.
  val slot = with(LocalDensity.current) { Rect(0f, 0f, CardWidth.toPx(), CardHeight.toPx()) }
  val responder =
    remember(slot) {
      object : BringIntoViewResponder {
        override fun calculateRectForParent(localRect: Rect) = slot

        override suspend fun bringChildIntoView(localRect: () -> Rect?) = Unit
      }
    }

  Column(modifier.width(CardWidth).zIndex(if (focused) 1f else 0f).bringIntoViewResponder(responder)) {
    Surface(
      onClick = { coords?.let { onOpen(Hero(t.imdbId, t.title, art, it.boundsInRoot())) } },
      onLongClick = onMenu,
      interactionSource = interaction,
      shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
      colors =
        ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color.Transparent),
      border = ClickableSurfaceDefaults.border(focusedBorder = Border.None),
      scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
      modifier =
        Modifier.fillMaxWidth()
          .graphicsLayer {
            scaleX = scale
            scaleY = scale
          }
          // The layer after the ring keeps the card's own drawing cached while the ring redraws.
          .then(if (pulse != null) Modifier.ring { pulse.value }.graphicsLayer() else Modifier)
          .onGloballyPositioned { coords = it },
    ) {
      Box {
        Poster(t.imdbId, t.title, art, Modifier.fillMaxWidth(), ratio = 16f / 9f, muted = progress != null)
        val extra = if (progress != null) 0.35f else 0f
        Box(Modifier.fillMaxSize().drawBehind { drawRect(Palette.scrim.copy(alpha = dim + extra)) })
        if (progress != null) {
          val (icon, label) =
            when (progress) {
              is Progress.Download ->
                Lucide.Download to stringResource(R.string.downloading) + " ${(progress.ratio * 100).toInt()}%"
              is Progress.Indexing ->
                Lucide.LoaderCircle to
                  stringResource(R.string.processing) + (progress.ratio?.let { " ${(it * 100).toInt()}%" } ?: "")
              Progress.IndexingFailed -> Lucide.TriangleAlert to stringResource(R.string.processing_failed)
            }
          val tint = if (progress is Progress.IndexingFailed) Palette.destructive else Palette.scrimForeground
          Pill(Modifier.align(Alignment.TopStart).padding(8.dp).graphicsLayer { alpha = text }) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(12.dp))
            Spacer(Modifier.width(5.dp))
            Text(label, style = MaterialTheme.typography.labelSmall, color = tint, maxLines = 1)
          }
        }
        if (mark?.duration != null) {
          Box(
            Modifier.align(Alignment.BottomStart)
              .fillMaxWidth()
              .height(3.dp)
              .background(Palette.scrimForeground.copy(alpha = 0.3f)),
          ) {
            Box(
              Modifier.fillMaxWidth((mark.position / mark.duration).toFloat().coerceIn(0f, 1f))
                .height(3.dp)
                .background(Palette.primary),
            )
          }
        }
      }
    }
    // The caption's slot is always there so a row never changes height as focus moves along it.
    if (caption && !captioned) Spacer(Modifier.height(Caption))
    else if (caption)
      Column(
        Modifier.height(Caption).padding(top = CaptionGap).offset(x = CaptionNudge).graphicsLayer { alpha = text },
      ) {
        Glide(
          t.title,
          MaterialTheme.typography.titleMedium.copy(fontSize = 14.5.sp),
          Palette.foreground,
          active = focused,
        )
        Spacer(Modifier.height(1.dp))
        Row {
          // Continue watching says where you are: the episode and what is left of it.
          // Elsewhere a movie's runtime or a show's years, then the one rating.
          if (resume) {
            val left =
              mark?.duration?.let { runtime(((it - mark.position) / 60).toInt().coerceAtLeast(1)) }
                ?: runtime(item?.runtimeMin)
            val facts =
              listOfNotNull(
                key?.takeIf { it != "movie" }?.let(::episodeLabel),
                left?.let { stringResource(R.string.time_left, it) },
              )
            if (facts.isNotEmpty()) Small(facts.joinToString(" · "), Modifier.alignByBaseline())
          } else {
            val fact =
              if (t.kind == "series") t.episodes?.seasons?.let { pluralStringResource(R.plurals.n_seasons, it, it) }
              else runtime(item?.runtimeMin)
            if (fact != null) Small(fact, Modifier.alignByBaseline())
            // Marks.tsx onPoster: the first of the person's sources that has a score.
            val r = item?.ratings
            (ratings ?: RATING_SOURCES)
              .firstNotNullOfOrNull { s ->
                when (s) {
                  "imdb" -> r?.imdb?.let { s to "%.1f".format(java.util.Locale.ROOT, it) }
                  "rottenTomatoes" -> r?.rottenTomatoes?.let { s to "${it.toInt()}%" }
                  "tmdb" -> r?.tmdb?.let { s to "%.1f".format(java.util.Locale.ROOT, it) }
                  else -> null
                }
              }
              ?.let { (s, score) ->
                // Lowered onto the lowercase facts beside it, which the bullet's cap-height centre
                // rides above; the spacer matches the side bearing the text leaves on its left.
                if (fact != null) {
                  Small(" · ", Modifier.alignByBaseline().offset(y = 1.dp))
                  Spacer(Modifier.width(2.dp))
                }
                // Centred on the digits beside it, which it outgrows by about 2 dp: flush on
                // the baseline it reads as riding high.
                val sink = with(LocalDensity.current) { BadgeSink.roundToPx() }
                val onLine = Modifier.alignBy { it.measuredHeight - sink }
                when (s) {
                  "imdb" -> ImdbMark(10.dp, onLine)
                  "rottenTomatoes" -> RtMark(r?.rottenTomatoes ?: 0.0, 10.dp, onLine)
                  else -> TmdbMark(10.dp, onLine)
                }
                Spacer(Modifier.width(4.dp))
                Small(score, Modifier.alignByBaseline(), letterSpacing = 0.1.sp)
              }
          }
        }
      }
  }
}

// The opened card, drawn over the whole screen where it was: it swells toward the
// viewer and thins out while the page comes up under it.
@Composable
fun HeroZoom(hero: Hero, onDone: () -> Unit) {
  val t = remember { Animatable(0f) }
  LaunchedEffect(hero) {
    t.animateTo(1f, spring(dampingRatio = 1f, stiffness = Spring.StiffnessMediumLow))
    onDone()
  }
  val density = LocalDensity.current
  val size = with(density) { hero.bounds.size.let { DpSize(it.width.toDp(), it.height.toDp()) } }
  Poster(
    hero.imdbId,
    hero.title,
    hero.art,
    Modifier.offset { IntOffset(hero.bounds.left.toInt(), hero.bounds.top.toInt()) }
      .size(size)
      .graphicsLayer {
        val s = 1f + 0.7f * t.value
        scaleX = s
        scaleY = s
        alpha = (1f - t.value) * (1f - t.value)
      },
    ratio = 16f / 9f,
  )
}

// Leanback's focused-card marquee, run once: ellipsised at rest; focused, a title too long for
// its slot waits, glides along to its end, holds there, and fades back to its start to stay.
@Composable
private fun Glide(text: String, style: TextStyle, color: Color, active: Boolean, modifier: Modifier = Modifier) {
  if (!active) {
    Text(text, style = style, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = modifier)
    return
  }
  val shift = remember { Animatable(0f) }
  val shown = remember { Animatable(1f) }
  var room by remember { mutableIntStateOf(0) }
  var width by remember { mutableIntStateOf(0) }
  val speed = with(LocalDensity.current) { GlideSpeed.toPx() }
  LaunchedEffect(room, width) {
    val over = width - room
    if (room == 0 || over <= 0) return@LaunchedEffect
    delay(GlideDelay)
    shift.animateTo(-over.toFloat(), tween((over / speed * 1000).roundToInt(), easing = LinearEasing))
    delay(GlideHold)
    shown.animateTo(0f, tween(200))
    shift.snapTo(0f)
    shown.animateTo(1f, tween(300))
  }
  Box(modifier.fillMaxWidth().clipToBounds().onSizeChanged { room = it.width }) {
    Text(
      text,
      style = style,
      color = color,
      maxLines = 1,
      softWrap = false,
      modifier =
        Modifier.wrapContentWidth(Alignment.Start, unbounded = true)
          .onSizeChanged { width = it.width }
          .graphicsLayer {
            translationX = shift.value
            alpha = shown.value
          },
    )
  }
}

// The focus ring: a stroke just outside the card, its radius grown by the same
// distance so it stays concentric with the card's corners.
private fun Modifier.ring(alpha: () -> Float) = drawWithContent {
  drawContent()
  val out = RingGap.toPx() + RingStroke.toPx() / 2
  drawRoundRect(
    Palette.scrimForeground.copy(alpha = alpha()),
    topLeft = Offset(-out, -out),
    size = Size(size.width + 2 * out, size.height + 2 * out),
    cornerRadius = CornerRadius(CardRadius.toPx() + out),
    style = Stroke(RingStroke.toPx()),
  )
}

@Composable
private fun Small(text: String, modifier: Modifier = Modifier, letterSpacing: TextUnit = TextUnit.Unspecified) =
  Text(
    dots(text),
    style = MaterialTheme.typography.labelSmall,
    color = Palette.mutedForeground,
    maxLines = 1,
    letterSpacing = letterSpacing,
    modifier = modifier,
  )

// Marks.tsx RATING_SOURCES: the order when the person never chose one.
val RATING_SOURCES = listOf("imdb", "rottenTomatoes", "tmdb")

// Marks.tsx: the provider badges, as vector drawables, at the size the web's h-4 gives them.
@Composable
fun ImdbMark(size: Dp = 16.dp, modifier: Modifier = Modifier) =
  Image(painterResource(R.drawable.mark_imdb), contentDescription = null, modifier = modifier.size(size))

@Composable
fun RtMark(score: Double, size: Dp = 16.dp, modifier: Modifier = Modifier) =
  Image(
    painterResource(if (score >= 60) R.drawable.mark_rt_fresh else R.drawable.mark_rt_rotten),
    contentDescription = null,
    modifier = modifier.size(size),
  )

@Composable
fun TmdbMark(size: Dp = 16.dp, modifier: Modifier = Modifier) =
  Image(painterResource(R.drawable.mark_tmdb), contentDescription = null, modifier = modifier.size(size))
