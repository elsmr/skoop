package io.github.elsmr.skoop.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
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
import io.github.elsmr.skoop.net.targetKey

// TitleCard.tsx for a remote: the poster alone, scaling up on focus. No
// caption and no ratings — from the sofa they only crowd the wall; the title
// page has them. Progress along the bottom edge when the file is partway; a download or
// an index in flight as a strip over the poster. A long press is the ⋯ menu.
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
  val key = targetKey(t, watch)
  val mark = watch?.partway(t.imdbId, key)
  val progress = remember(t.imdbId, snap) { progressOf(t, snap) }

  Surface(
    onClick = onOpen,
    onLongClick = onMenu,
    interactionSource = interaction,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
    colors =
      ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color.Transparent),
    scale = ClickableSurfaceDefaults.scale(focusedScale = if ("noscale" in Perf) 1f else 1.06f),
    modifier =
      modifier.fillMaxWidth().then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier),
  ) {
    Box {
      Poster(
        t.imdbId,
        t.title,
        t.item?.poster?.let(LocalDaemon.current::url).takeIf { "noposter" !in Perf },
        Modifier.fillMaxWidth(),
      )
      // What is still on its way, over the bottom gradient, always shown.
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
          Modifier.align(Alignment.BottomStart).fillMaxWidth().height(2.dp).background(Color.White.copy(alpha = 0.3f))
        ) {
          Box(
            Modifier.fillMaxWidth((mark.position / mark.duration).toFloat().coerceIn(0f, 1f))
              .height(2.dp)
              .background(Palette.primary)
          )
        }
      }
    }
  }
}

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
