package io.github.elsmr.skoop.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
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
val CardGap = 16.dp
private const val GROW = 1.08f
private val Caption = 40.dp

// The Android TV home's landscape tile: the backdrop, dimmed until focused, then
// grown from its left edge — the row scrolls it flush with the margin, so the
// edge is what must hold still — behind a slow white pulse, with the title and
// facts fading in underneath. Only the active card carries text; on a wall of
// them the captions would be the wall. Progress along the bottom edge when the
// file is partway; a download or an index in flight as a strip. Long press is the ⋯ menu.
@Composable
fun TitleCard(
  t: LibraryRow,
  watch: WatchState?,
  snap: Snapshot = Snapshot(),
  onOpen: () -> Unit,
  onMenu: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
  focusRequester: FocusRequester? = null,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val key = targetKey(t, watch)
  val mark = watch?.partway(t.imdbId, key)
  val progress = remember(t.imdbId, snap) { progressOf(t, snap) }
  val item = t.item
  val art = (item?.thumb ?: item?.backdrop ?: item?.poster)?.let(LocalDaemon.current::url)

  val scale by animateFloatAsState(if (focused) GROW else 1f, label = "grow")
  val dim by animateFloatAsState(if (focused) 0f else 0.3f, label = "dim")
  val text by animateFloatAsState(if (focused) 1f else 0f, tween(250), label = "caption")
  val pulse by
    rememberInfiniteTransition(label = "ring")
      .animateFloat(0.45f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "pulse")

  Column(modifier.width(CardWidth).zIndex(if (focused) 1f else 0f)) {
    Surface(
      onClick = onOpen,
      onLongClick = onMenu,
      interactionSource = interaction,
      shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
      colors =
        ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color.Transparent),
      border =
        ClickableSurfaceDefaults.border(
          focusedBorder =
            Border(
              BorderStroke(3.dp, Color.White.copy(alpha = pulse)),
              inset = 3.dp,
              shape = MaterialTheme.shapes.medium,
            )
        ),
      scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
      modifier =
        Modifier.fillMaxWidth()
          .graphicsLayer {
            scaleX = scale
            scaleY = scale
            transformOrigin = TransformOrigin(0f, 0.5f)
          }
          .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier),
    ) {
      Box {
        Poster(t.imdbId, t.title, art, Modifier.fillMaxWidth(), ratio = 16f / 9f)
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = dim)))
        if (progress != null) {
          Box(
            Modifier.align(Alignment.BottomStart)
              .fillMaxWidth()
              .background(Brush.verticalGradient(0f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.8f)))
              .padding(horizontal = 8.dp, vertical = 6.dp)
          ) {
            Text(
              when (progress) {
                is Progress.Download ->
                  stringResource(R.string.downloading) + " · " + "${(progress.ratio * 100).toInt()}%"
                is Progress.Indexing ->
                  stringResource(R.string.indexing_for_playback) +
                    (progress.ratio?.let { " · ${(it * 100).toInt()}%" } ?: "")
                Progress.IndexingFailed -> stringResource(R.string.indexing_failed)
              },
              style = MaterialTheme.typography.labelSmall,
              color = if (progress is Progress.IndexingFailed) Palette.destructive else Color.White.copy(alpha = 0.85f),
              maxLines = 1,
            )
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
    Column(Modifier.height(Caption).padding(top = 10.dp).alpha(text)) {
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
