package io.github.elsmr.skoop.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.Episode
import io.github.elsmr.skoop.net.ItemDetail
import io.github.elsmr.skoop.net.LibraryRow
import io.github.elsmr.skoop.net.MediaFile
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.WatchState
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.targetKey

fun clock(seconds: Double): String {
  val s = seconds.toInt(); val h = s / 3600; val m = s % 3600 / 60; val sec = s % 60
  return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}

// TitlePage.tsx's hero and seasons for a remote. `row` is what the card
// already knew, so the page paints before the detail arrives.
@Composable
fun TitleScreen(
  daemon: Daemon,
  row: LibraryRow?,
  imdbId: String,
  watch: WatchState?,
  onPlay: (key: String, at: Double?) -> Unit,
  onBack: () -> Unit,
) {
  var detail by remember { mutableStateOf<ItemDetail?>(null) }
  var files by remember { mutableStateOf<List<MediaFile>>(emptyList()) }
  var error by remember { mutableStateOf<String?>(null) }
  val haze = remember { HazeState() }
  val play = remember { FocusRequester() }

  LaunchedEffect(imdbId) {
    when (val d = daemon.item(imdbId)) {
      is Outcome.Ok -> detail = d.value
      is Outcome.Err -> error = d.message
    }
    when (val f = daemon.files(imdbId)) {
      is Outcome.Ok -> files = f.value
      is Outcome.Err -> {}
    }
  }

  val item = detail?.item ?: row?.item
  val title = item?.title ?: row?.title ?: ""
  val year = item?.year ?: row?.year
  val kind = item?.kind ?: row?.kind ?: "movie"
  val owned = files.map { it.key }.toSet()
  val target = if (kind == "movie") (if ("movie" in owned) "movie" else null)
    else watch?.next?.get(imdbId)?.takeIf { it in owned } ?: files.map { it.key }.maxOrNull()
  val partway = target?.let { watch?.partway(imdbId, it) }
  // The season shown: the viewer's pick, else the one the Play button points at.
  var picked by rememberSaveable { mutableStateOf<Int?>(null) }
  val seasons = detail?.seasons ?: emptyList()
  val season = picked ?: seasons.firstOrNull { s -> s.episodes.any { it.key == target } }?.season ?: seasons.firstOrNull()?.season ?: 1

  LaunchedEffect(target) { if (target != null) runCatching { play.requestFocus() } }

  Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().hazeSource(haze).padding(start = PageX, end = PageX, top = BarHeight + 28.dp)) {
      Row {
          Poster(imdbId, title, item?.poster?.let(daemon::url), Modifier.width(176.dp))
          Spacer(Modifier.width(28.dp))
          Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.Bottom) {
              Text(title, style = MaterialTheme.typography.headlineMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
              if (year != null) {
                Spacer(Modifier.width(10.dp))
                Text("($year)", style = MaterialTheme.typography.headlineMedium.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Normal), color = Palette.mutedForeground)
              }
            }
            Spacer(Modifier.height(8.dp))
            Text(
              listOfNotNull(
                stringResource(if (kind == "show") R.string.show else R.string.movie),
                item?.status,
                runtime(item?.runtimeMin),
                item?.genres?.take(3)?.joinToString(", "),
              ).joinToString("  ·  "),
              style = MaterialTheme.typography.bodyMedium,
              color = Palette.mutedForeground,
            )
            val r = item?.ratings
            if (r?.imdb != null || r?.rottenTomatoes != null) {
              Spacer(Modifier.height(14.dp))
              Row(verticalAlignment = Alignment.CenterVertically) {
                if (r.imdb != null) { ImdbMark(); Spacer(Modifier.width(6.dp)); Text("%.1f".format(r.imdb), style = MaterialTheme.typography.labelMedium); Spacer(Modifier.width(16.dp)) }
                if (r.rottenTomatoes != null) { RtMark(r.rottenTomatoes); Spacer(Modifier.width(6.dp)); Text("${r.rottenTomatoes.toInt()}%", style = MaterialTheme.typography.labelMedium) }
              }
            }
            if (item?.overview != null) {
              Spacer(Modifier.height(16.dp))
              Text(item.overview, style = MaterialTheme.typography.bodyMedium, color = Palette.foreground.copy(alpha = 0.85f), maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(24.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
              if (target != null) {
                SkoopButton(
                  label = stringResource(if (partway != null) R.string.resume else R.string.play),
                  icon = Icons.Filled.PlayArrow,
                  onClick = { onPlay(target, null) },
                  modifier = Modifier.focusRequester(play),
                  trailing = {
                    val extra = listOfNotNull(target.takeIf { it != "movie" }, partway?.let { "from ${clock(it.position)}" }).joinToString(" · ")
                    if (extra.isNotEmpty()) Text(extra, style = MaterialTheme.typography.labelMedium, color = Palette.foreground.copy(alpha = 0.7f))
                  },
                )
                if (partway != null) GhostButton(stringResource(R.string.from_the_beginning), onClick = { onPlay(target, 0.0) }, icon = Icons.Filled.Refresh)
              } else if (files.isEmpty() && error == null && detail != null) {
                Text(stringResource(R.string.not_in_your_library_yet), style = MaterialTheme.typography.bodyMedium, color = Palette.mutedForeground, modifier = Modifier.padding(vertical = 12.dp))
              }
            }
            if (error != null) { Spacer(Modifier.height(12.dp)); Text(error!!, color = Palette.destructive, style = MaterialTheme.typography.bodyMedium) }
          }
      }
      if (kind == "show" && seasons.isNotEmpty()) {
        Spacer(Modifier.height(24.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.focusRestorer()) {
          items(seasons.size) { i ->
            val s = seasons[i]
            SeasonPill("Season ${s.season}", selected = s.season == season, onClick = { picked = s.season })
          }
        }
        Spacer(Modifier.height(12.dp))
        val eps = seasons.firstOrNull { it.season == season }?.episodes ?: emptyList()
        LazyColumn(contentPadding = PaddingValues(bottom = PageY), modifier = Modifier.weight(1f).focusRestorer()) {
          items(eps.size, key = { eps[it].key }) { i ->
            EpisodeRow(eps[i], onDisk = eps[i].key in owned, mark = watch?.partway(imdbId, eps[i].key), watched = watch?.rows?.any { it.imdbId == imdbId && it.key == eps[i].key && it.watched } == true, onPlay = { onPlay(eps[i].key, null) })
          }
        }
      }
    }
    GlassBar(haze, Modifier.align(Alignment.TopStart)) {
      BackButton(stringResource(R.string.library), onBack)
      Spacer(Modifier.width(12.dp))
      Text(title, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
  }
}

@Composable
private fun SeasonPill(label: String, selected: Boolean, onClick: () -> Unit) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors = ClickableSurfaceDefaults.colors(
      containerColor = if (selected) Palette.muted else Color.Transparent,
      focusedContainerColor = Palette.accent,
      contentColor = if (selected) Palette.foreground else Palette.mutedForeground,
      focusedContentColor = Palette.foreground,
    ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
  ) { Row(Modifier.padding(horizontal = 10.dp, vertical = 5.dp)) { Text(label, style = MaterialTheme.typography.labelLarge) } }
}

// Seasons.tsx's episode line: number, name, aired; on disk plays, missing is dimmed.
@Composable
private fun EpisodeRow(e: Episode, onDisk: Boolean, mark: io.github.elsmr.skoop.net.WatchView?, watched: Boolean, onPlay: () -> Unit) {
  Surface(
    onClick = onPlay,
    enabled = onDisk,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors = ClickableSurfaceDefaults.colors(
      containerColor = Color.Transparent,
      focusedContainerColor = Palette.accent,
      disabledContainerColor = Color.Transparent,
      contentColor = if (onDisk) Palette.foreground else Palette.mutedForeground.copy(alpha = 0.6f),
      focusedContentColor = Palette.foreground,
    ),
    border = ClickableSurfaceDefaults.border(focusedBorder = Border(BorderStroke(1.dp, Palette.ring), shape = MaterialTheme.shapes.small)),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
      Text("%d".format(e.episode), style = MaterialTheme.typography.labelLarge, color = Palette.mutedForeground, modifier = Modifier.width(32.dp))
      Column(Modifier.weight(1f)) {
        Text(e.title ?: e.key, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(
          listOfNotNull(e.aired, runtime(e.runtimeMin), when { watched -> "watched"; mark?.duration != null -> "${(100 * mark.position / mark.duration).toInt()}% watched"; e.active -> "downloading"; !onDisk && e.aired != null -> "missing"; !onDisk -> "not aired"; else -> null }).joinToString("  ·  "),
          style = MaterialTheme.typography.bodySmall,
          color = Palette.mutedForeground,
        )
      }
      if (mark?.duration != null) Box(Modifier.width(80.dp).height(3.dp).background(Color.White.copy(alpha = 0.3f))) {
        Box(Modifier.fillMaxWidth((mark.position / mark.duration).toFloat().coerceIn(0f, 1f)).height(3.dp).background(Palette.primary))
      }
    }
  }
}
