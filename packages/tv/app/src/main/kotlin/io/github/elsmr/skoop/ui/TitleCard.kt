package io.github.elsmr.skoop.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import io.github.elsmr.skoop.net.LibraryRow
import io.github.elsmr.skoop.net.WatchState
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.targetKey

// TitleCard.tsx for a remote: the poster scales up on focus with the ring
// glow, the ratings strip slides in over the bottom gradient, the caption
// sits beneath. Progress along the bottom edge when the file is partway.
@Composable
fun TitleCard(
  t: LibraryRow,
  watch: WatchState?,
  onOpen: () -> Unit,
  modifier: Modifier = Modifier,
  focusRequester: FocusRequester? = null,
  onFocused: (() -> Unit)? = null,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val lift by animateFloatAsState(if (focused) -4f else 0f, CardSpring, label = "lift")
  val key = targetKey(t, watch)
  val mark = watch?.partway(t.imdbId, key)
  val ratings = t.item?.ratings
  val hasRatings = ratings?.imdb != null || ratings?.rottenTomatoes != null
  if (focused) onFocused?.invoke()

  Column(modifier.graphicsLayer { translationY = lift }) {
    Surface(
      onClick = onOpen,
      interactionSource = interaction,
      shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
      colors = ClickableSurfaceDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color.Transparent),
      scale = ClickableSurfaceDefaults.scale(focusedScale = 1.06f),
      border = ClickableSurfaceDefaults.border(
        focusedBorder = Border(BorderStroke(2.dp, Palette.ring), inset = 2.dp, shape = MaterialTheme.shapes.medium),
      ),
      modifier = Modifier.fillMaxWidth().then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier),
    ) {
      Box {
        Poster(t.imdbId, t.title, t.item?.poster?.let(LocalDaemon.current::url), Modifier.fillMaxWidth())
        // Ratings: from-black/85 via-black/50 to transparent, revealed on focus.
        androidx.compose.animation.AnimatedVisibility(
          visible = focused && hasRatings,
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
            if (ratings?.imdb != null) {
              ImdbMark(); Spacer(Modifier.width(5.dp))
              Text("%.1f".format(ratings.imdb), style = MaterialTheme.typography.labelSmall, color = Color.White)
              Spacer(Modifier.width(12.dp))
            }
            if (ratings?.rottenTomatoes != null) {
              RtMark(ratings.rottenTomatoes); Spacer(Modifier.width(5.dp))
              Text("${ratings.rottenTomatoes.toInt()}%", style = MaterialTheme.typography.labelSmall, color = Color.White)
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
    Text(
      listOfNotNull(t.year?.toString(), if (t.kind == "movie") runtime(t.item?.runtimeMin) else null).joinToString(" · "),
      style = MaterialTheme.typography.labelSmall,
      color = Palette.mutedForeground,
      maxLines = 1,
      modifier = Modifier.padding(horizontal = 2.dp),
    )
  }
}

// Marks.tsx: IMDb's yellow square, Rotten Tomatoes' red/green disc.
@Composable
fun ImdbMark() {
  Box(Modifier.width(26.dp).height(12.dp).clip(MaterialTheme.shapes.extraSmall).background(Color(0xFFF5C518)), contentAlignment = Alignment.Center) {
    Text("IMDb", style = MaterialTheme.typography.labelSmall.copy(fontSize = androidx.compose.ui.unit.TextUnit(9f, androidx.compose.ui.unit.TextUnitType.Sp), fontWeight = FontWeight.SemiBold), color = Color.Black)
  }
}

@Composable
fun RtMark(score: Double) {
  val fresh = score >= 60
  Box(Modifier.width(12.dp).height(12.dp).clip(androidx.compose.foundation.shape.CircleShape).background(if (fresh) Color(0xFFFA320A) else Color(0xFF0AC855)))
}
