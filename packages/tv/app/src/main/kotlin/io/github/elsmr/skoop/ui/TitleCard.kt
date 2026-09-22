package io.github.elsmr.skoop.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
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
import io.github.elsmr.skoop.net.LibraryRow
import io.github.elsmr.skoop.net.Progress
import io.github.elsmr.skoop.net.Snapshot
import io.github.elsmr.skoop.net.WatchState
import io.github.elsmr.skoop.net.progressOf
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.targetKey

// Four and a bit across at 960 dp between the overscan margins, so the fifth
// card is visibly cut off and reads as "there is more".
val CardWidth = 190.dp
val CardGap = 24.dp
private const val GROW = 1.06f
private val Caption = 40.dp
private val RingGap = 3.dp
private val RingStroke = 3.dp
// MaterialTheme.shapes.medium, which the Poster clips to; the ring's radius follows it.
private val CardRadius = 10.dp

// The Android TV home's landscape tile: the backdrop, dimmed until focused, then
// grown from its left edge — the row scrolls it flush with the margin, so the
// edge is what must hold still — behind a slow white pulse, with the title and
// facts fading in underneath. Only the active card carries text; on a wall of
// them the captions would be the wall. Progress along the bottom edge when the
// file is partway; what is still on its way is greyed out, and says so in a pill
// when focused. Long press is the ⋯ menu.
@Composable
fun TitleCard(
  t: LibraryRow,
  watch: WatchState?,
  snap: Snapshot = Snapshot(),
  onOpen: () -> Unit,
  onMenu: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val key = targetKey(t, watch)
  val mark = watch?.partway(t.imdbId, key)
  val progress = remember(t.imdbId, snap) { progressOf(t, snap) }
  val item = t.item
  val art = (item?.thumb ?: item?.backdrop ?: item?.poster)?.let(LocalDaemon.current::url)

  // All read in the draw phase, never in composition: a pulse read here would
  // recompose every card on screen on every frame.
  val scale by animateFloatAsState(if (focused) GROW else 1f, label = "grow")
  val dim by animateFloatAsState(if (focused) 0f else 0.3f, label = "dim")
  val text by animateFloatAsState(if (focused) 1f else 0f, tween(250), label = "caption")
  val pulse =
    if (focused)
      rememberInfiniteTransition(label = "ring")
        .animateFloat(0.45f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "pulse")
    else null

  Column(modifier.width(CardWidth).zIndex(if (focused) 1f else 0f)) {
    Surface(
      onClick = onOpen,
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
            transformOrigin = TransformOrigin(0f, 0.5f)
          }
          // The layer after the ring keeps the card's own drawing cached while the ring redraws.
          .then(if (pulse != null) Modifier.ring { pulse.value }.graphicsLayer() else Modifier),
    ) {
      Box {
        Poster(t.imdbId, t.title, art, Modifier.fillMaxWidth(), ratio = 16f / 9f, muted = progress != null)
        val extra = if (progress != null) 0.35f else 0f
        Box(Modifier.fillMaxSize().drawBehind { drawRect(Color.Black.copy(alpha = dim + extra)) })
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
          val tint = if (progress is Progress.IndexingFailed) Palette.destructive else Color.White
          Pill(Modifier.align(Alignment.TopStart).padding(8.dp).graphicsLayer { alpha = text }) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(12.dp))
            Spacer(Modifier.width(5.dp))
            Text(label, style = MaterialTheme.typography.labelSmall, color = tint, maxLines = 1)
          }
        }
        if (mark?.duration != null) {
          Box(
            Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).background(Color.White.copy(alpha = 0.3f))
          ) {
            Box(
              Modifier.fillMaxWidth((mark.position / mark.duration).toFloat().coerceIn(0f, 1f))
                .height(3.dp)
                .background(Palette.primary)
            )
          }
        }
      }
    }
    // The caption's slot is always there so a row never changes height as focus moves along it.
    Column(Modifier.height(Caption).padding(top = 10.dp).graphicsLayer { alpha = text }) {
      Text(
        t.title,
        style = MaterialTheme.typography.labelLarge,
        color = Palette.foreground,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
      Row(verticalAlignment = Alignment.CenterVertically) {
        val facts = listOfNotNull(runtime(item?.runtimeMin), t.year?.toString())
        if (facts.isNotEmpty()) Small(facts.joinToString(" · "))
        item?.ratings?.imdb?.let {
          Spacer(Modifier.width(8.dp))
          ImdbMark(12.dp)
          Spacer(Modifier.width(3.dp))
          Small("%.1f".format(java.util.Locale.ROOT, it))
        }
        item?.ratings?.rottenTomatoes?.let {
          Spacer(Modifier.width(8.dp))
          RtMark(it, 12.dp)
          Spacer(Modifier.width(3.dp))
          Small("${it.toInt()}%")
        }
      }
    }
  }
}

// The focus ring: a stroke just outside the card, its radius grown by the same
// distance so it stays concentric with the card's corners.
private fun Modifier.ring(alpha: () -> Float) = drawWithContent {
  drawContent()
  val out = RingGap.toPx() + RingStroke.toPx() / 2
  drawRoundRect(
    Color.White.copy(alpha = alpha()),
    topLeft = Offset(-out, -out),
    size = Size(size.width + 2 * out, size.height + 2 * out),
    cornerRadius = CornerRadius(CardRadius.toPx() + out),
    style = Stroke(RingStroke.toPx()),
  )
}

@Composable
private fun Small(text: String) =
  Text(text, style = MaterialTheme.typography.labelSmall, color = Palette.mutedForeground, maxLines = 1)

// Marks.tsx: the provider badges, as vector drawables, at the size the web's h-4 gives them.
@Composable
fun ImdbMark(size: Dp = 16.dp) =
  Image(painterResource(R.drawable.mark_imdb), contentDescription = null, modifier = Modifier.size(size))

@Composable
fun RtMark(score: Double, size: Dp = 16.dp) =
  Image(
    painterResource(if (score >= 60) R.drawable.mark_rt_fresh else R.drawable.mark_rt_rotten),
    contentDescription = null,
    modifier = Modifier.size(size),
  )

@Composable
fun TmdbMark(size: Dp = 16.dp) =
  Image(painterResource(R.drawable.mark_tmdb), contentDescription = null, modifier = Modifier.size(size))
