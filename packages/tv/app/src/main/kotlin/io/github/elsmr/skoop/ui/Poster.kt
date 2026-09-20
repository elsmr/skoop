package io.github.elsmr.skoop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import coil3.compose.AsyncImage

// Poster.tsx: a gradient from the id with the title on it, and the real
// poster fading in over it once loaded (Coil's crossfade).
@Composable
fun Poster(imdbId: String, title: String, src: String?, modifier: Modifier = Modifier) {
  val (h1, h2) = remember(imdbId) { hues(imdbId) }
  val gradient = remember(imdbId) {
    Brush.linearGradient(
      listOf(oklch(0.35f, 0.06f, h1.toFloat()), oklch(0.18f, 0.04f, h2.toFloat())),
      start = Offset(0f, 0f),
      end = Offset(300f, 900f),
    )
  }
  Box(modifier.aspectRatio(2f / 3f).clip(MaterialTheme.shapes.medium).background(gradient)) {
    Text(
      title,
      style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold, lineHeight = 15.sp),
      color = Palette.foreground.copy(alpha = 0.8f),
      maxLines = 4,
      overflow = TextOverflow.Ellipsis,
      modifier = Modifier.align(Alignment.BottomStart).padding(8.dp),
    )
    if (src != null) AsyncImage(model = src, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
  }
}
