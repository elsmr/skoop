package io.github.elsmr.skoop.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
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
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.targetKey

// TitleCard.tsx for a remote: the poster scales up on focus, the ratings
// strip slides in over the bottom gradient, the caption sits beneath.
// Progress along the bottom edge when the file is partway; a download or
// an index in flight as a strip over the poster. A long press is the ⋯ menu.
@Composable
fun TitleCard(
  t: LibraryRow,
  watch: WatchState?,
  snap: Snapshot = Snapshot(),
  // Rating sources to show, in order; null = IMDb and RT.
  ratingsOrder: List<String>? = null,
  onOpen: () -> Unit,
  onMenu: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
  focusRequester: FocusRequester? = null,
  resume: Boolean = false,
  // The episode a Continue watching card stands for, once its name is known.
  episodeTitle: String? = null,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val lift by animateFloatAsState(if (focused) -4f else 0f, CardSpring, label = "lift")
  val key = targetKey(t, watch)
  val mark = watch?.partway(t.imdbId, key)
  val r = t.item?.ratings
  val ratings = (ratingsOrder ?: listOf("imdb", "rottenTomatoes")).filter { s ->
    when (s) { "imdb" -> r?.imdb != null; "rottenTomatoes" -> r?.rottenTomatoes != null; "tmdb" -> r?.tmdb != null; else -> false }
  }
  val progress = remember(t.imdbId, snap) { progressOf(t, snap) }

  Column(modifier.graphicsLayer { translationY = lift }) {
    Surface(
      onClick = onOpen,
      onLongClick = onMenu,
      interactionSource = interaction,
      shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
      colors = ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color.Transparent),
      scale = ClickableSurfaceDefaults.scale(focusedScale = 1.06f),
      modifier = Modifier.fillMaxWidth().then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier),
    ) {
      Box {
        Poster(t.imdbId, t.title, t.item?.poster?.let(LocalDaemon.current::url), Modifier.fillMaxWidth())
        // What is still on its way, over the bottom gradient, always shown.
        if (progress != null) {
          Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().background(Brush.verticalGradient(0f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.8f))).padding(horizontal = 8.dp, vertical = 6.dp)) {
            Text(
              when (progress) {
                is Progress.Download -> stringResource(R.string.downloading) + " · " + "${(progress.ratio * 100).toInt()}%"
                is Progress.Indexing -> stringResource(R.string.indexing_for_playback) + (progress.ratio?.let { " · ${(it * 100).toInt()}%" } ?: "")
                Progress.IndexingFailed -> stringResource(R.string.indexing_failed)
              },
              style = MaterialTheme.typography.labelSmall,
              color = if (progress is Progress.IndexingFailed) Palette.destructive else Color.White.copy(alpha = 0.85f),
              maxLines = 1,
            )
          }
        }
        // Ratings: from-black/85 via-black/50 to transparent, revealed on focus.
        androidx.compose.animation.AnimatedVisibility(
          visible = focused && ratings.isNotEmpty() && progress == null,
          enter = fadeIn() + slideInVertically { it / 4 },
          exit = fadeOut() + slideOutVertically { it / 4 },
          modifier = Modifier.align(Alignment.BottomStart).fillMaxWidth(),
        ) {
          Row(
            Modifier
              .fillMaxWidth()
              .height(40.dp)
              .background(Brush.verticalGradient(0f to Color.Transparent, 0.5f to Color.Black.copy(alpha = 0.5f), 1f to Color.Black.copy(alpha = 0.85f)))
              .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.Bottom,
          ) {
            ratings.forEachIndexed { i, s ->
              if (i > 0) Spacer(Modifier.width(12.dp))
              when (s) {
                "imdb" -> { ImdbMark(14.dp); Spacer(Modifier.width(5.dp)); Text("%.1f".format(r?.imdb), style = MaterialTheme.typography.labelSmall, color = Color.White) }
                "rottenTomatoes" -> { RtMark(r?.rottenTomatoes ?: 0.0, 14.dp); Spacer(Modifier.width(5.dp)); Text("${r?.rottenTomatoes?.toInt()}%", style = MaterialTheme.typography.labelSmall, color = Color.White) }
                else -> { TmdbMark(14.dp); Spacer(Modifier.width(5.dp)); Text("%.1f".format(r?.tmdb), style = MaterialTheme.typography.labelSmall, color = Color.White) }
              }
            }
          }
        }
        if (mark?.duration != null) {
          Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(2.dp).background(Color.White.copy(alpha = 0.3f))) {
            Box(Modifier.fillMaxWidth((mark.position / mark.duration).toFloat().coerceIn(0f, 1f)).height(2.dp).background(Palette.primary))
          }
        }
      }
    }
    Spacer(Modifier.height(6.dp))
    Text(t.title, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 2.dp))
    // TitleCard.tsx's caption: year and runtime for a film, the episode for a resume card, the years and season count for a show.
    val seasons = t.episodes?.seasons
    Text(
      when {
        t.kind == "movie" -> listOfNotNull(t.year?.toString(), runtime(t.item?.runtimeMin))
        resume -> listOfNotNull(key, episodeTitle)
        else -> listOfNotNull(t.years, seasons?.let { pluralStringResource(R.plurals.n_seasons, it, it) })
      }.joinToString(" · "),
      style = MaterialTheme.typography.labelSmall,
      color = Palette.mutedForeground,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
      modifier = Modifier.padding(horizontal = 2.dp),
    )
  }
}

// Marks.tsx: the provider badges, as vector drawables, at the size the web's h-4 gives them.
@Composable
fun ImdbMark(size: Dp = 16.dp) = Image(painterResource(R.drawable.mark_imdb), contentDescription = null, modifier = Modifier.size(size))

@Composable
fun RtMark(score: Double, size: Dp = 16.dp) =
  Image(painterResource(if (score >= 60) R.drawable.mark_rt_fresh else R.drawable.mark_rt_rotten), contentDescription = null, modifier = Modifier.size(size))

@Composable
fun TmdbMark(size: Dp = 16.dp) = Image(painterResource(R.drawable.mark_tmdb), contentDescription = null, modifier = Modifier.size(size))
