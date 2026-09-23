package io.github.elsmr.skoop.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.RefreshCw
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Episode
import io.github.elsmr.skoop.net.ItemDetail
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.MediaFile
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.Ratings
import io.github.elsmr.skoop.net.WatchView
import io.github.elsmr.skoop.net.runtime
import kotlinx.coroutines.launch

fun clock(seconds: Double): String {
  val s = seconds.toInt()
  val h = s / 3600
  val m = s % 3600 / 60
  val sec = s % 60
  return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}

// "S01E04" → "S1 E4", as the web's episode labels read.
fun episodeLabel(key: String): String =
  Regex("S(\\d+)E(\\d+)").matchEntire(key)?.let { "S${it.groupValues[1].toInt()} E${it.groupValues[2].toInt()}" } ?: key

// TitlePage.tsx's hero, Next up and seasons for a remote. The library row is
// what the card already knew, so the page paints before the detail arrives.
@Composable
fun TitleScreen(
  live: Live,
  imdbId: String,
  onPlay: (key: String, at: Double?) -> Unit,
  onBack: () -> Unit,
) {
  val daemon = live.daemon
  val rows by live.rows.collectAsStateWithLifecycle()
  val watch by live.watch.collectAsStateWithLifecycle()
  val prefs by live.prefs.collectAsStateWithLifecycle()
  val row = rows?.firstOrNull { it.imdbId == imdbId }
  var detail by remember { mutableStateOf<ItemDetail?>(null) }
  var files by remember { mutableStateOf<List<MediaFile>>(emptyList()) }
  var error by remember { mutableStateOf<String?>(null) }
  var menu by remember { mutableStateOf<Episode?>(null) }
  var titleMenu by remember { mutableStateOf(false) }
  val play = remember { FocusRequester() }
  val scope = rememberCoroutineScope()

  LaunchedEffect(imdbId, rows) {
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
  val episodes = detail?.seasons?.flatMap { it.episodes } ?: emptyList()
  val target =
    if (kind == "movie") (if ("movie" in owned) "movie" else null)
    else watch?.next?.get(imdbId)?.takeIf { it in owned } ?: files.map { it.key }.filter { it != "movie" }.maxOrNull()
  val next = target?.let { k -> episodes.firstOrNull { it.key == k } }
  val partway = target?.let { watch?.partway(imdbId, it) }
  // The season shown: the viewer's pick, else the one the Play button points at.
  var picked by rememberSaveable { mutableStateOf<Int?>(null) }
  val seasons = detail?.seasons ?: emptyList()
  val season = picked ?: next?.season ?: seasons.firstOrNull()?.season ?: 1
  val watchedKeys = watch?.rows?.filter { it.imdbId == imdbId && it.watched }?.map { it.key }?.toSet() ?: emptySet()
  val allWatched =
    if (kind == "movie") "movie" in watchedKeys else owned.isNotEmpty() && owned.all { it in watchedKeys }
  val act = { block: suspend () -> Unit ->
    scope.launch {
      block()
      live.refreshWatch()
    }
    Unit
  }

  LaunchedEffect(target) { if (target != null) runCatching { play.requestFocus() } }

  Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().padding(start = PageX, end = PageX, top = PageY)) {
      // TitlePage.tsx: a ghost "← Library" over the content, no bar — the page
      // already says the title once. -ml-2 there; the pill's own padding here.
      BackButton(stringResource(R.string.library), onBack, Modifier.offset(x = (-10).dp))
      Spacer(Modifier.height(16.dp))
      Row {
        Poster(imdbId, title, item?.poster?.let(daemon::url), Modifier.width(176.dp))
        Spacer(Modifier.width(28.dp))
        Column(Modifier.weight(1f)) {
          Row(verticalAlignment = Alignment.Bottom) {
            Text(title, style = MaterialTheme.typography.headlineMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (year != null) {
              Spacer(Modifier.width(10.dp))
              Text(
                "($year)",
                style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Normal),
                color = Palette.mutedForeground,
              )
            }
          }
          Spacer(Modifier.height(8.dp))
          Text(
            dots(
              listOfNotNull(
                  stringResource(if (kind == "show") R.string.show else R.string.movie),
                  item?.status,
                  runtime(item?.runtimeMin),
                  item?.genres?.take(3)?.joinToString(", "),
                )
                .joinToString("  ·  ")
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = Palette.mutedForeground,
          )
          RatingsRow(item?.ratings, prefs.ratings)
          if (item?.tagline != null) {
            Spacer(Modifier.height(14.dp))
            Text(
              item.tagline,
              style = MaterialTheme.typography.titleMedium,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          if (item?.overview != null) {
            Spacer(Modifier.height(if (item.tagline != null) 6.dp else 16.dp))
            Text(
              item.overview,
              style = MaterialTheme.typography.bodyMedium,
              color = Palette.foreground.copy(alpha = 0.85f),
              maxLines = 3,
              overflow = TextOverflow.Ellipsis,
            )
          }
          if (!item?.cast.isNullOrEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(
              dots(stringResource(R.string.cast) + "  ·  " + item.cast.take(6).joinToString(", ")),
              style = MaterialTheme.typography.bodySmall,
              color = Palette.mutedForeground,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          Spacer(Modifier.height(20.dp))
          Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (target != null) {
              SkoopButton(
                label = stringResource(if (partway != null) R.string.resume else R.string.play),
                icon = PlayFilled,
                onClick = { onPlay(target, null) },
                modifier = Modifier.focusRequester(play),
                trailing = {
                  val extra =
                    listOfNotNull(
                        next?.let { listOfNotNull(episodeLabel(it.key), it.title).joinToString(" · ") }
                          ?: target.takeIf { it != "movie" }?.let(::episodeLabel),
                        partway?.let { stringResource(R.string.from_time, clock(it.position)) },
                      )
                      .joinToString(" · ")
                  if (extra.isNotEmpty())
                    Text(
                      dots(extra),
                      style = MaterialTheme.typography.labelMedium,
                      color = Palette.foreground.copy(alpha = 0.7f),
                      maxLines = 1,
                      overflow = TextOverflow.Ellipsis,
                    )
                },
              )
              if (partway != null)
                GhostButton(
                  stringResource(R.string.from_the_beginning),
                  onClick = { onPlay(target, 0.0) },
                  icon = Lucide.RefreshCw,
                )
              IconPill(Lucide.Ellipsis, stringResource(R.string.more), onClick = { titleMenu = true })
            } else if (files.isEmpty() && error == null && detail != null) {
              Text(
                stringResource(R.string.not_in_your_library_yet),
                style = MaterialTheme.typography.bodyMedium,
                color = Palette.mutedForeground,
                modifier = Modifier.padding(vertical = 12.dp),
              )
            }
          }
          if (error != null) {
            Spacer(Modifier.height(12.dp))
            Text(error!!, color = Palette.destructive, style = MaterialTheme.typography.bodyMedium)
          }
        }
      }
      if (kind == "show" && seasons.isNotEmpty()) {
        Spacer(Modifier.height(20.dp))
        if (next != null && (next.still != null || next.overview != null)) {
          NextUp(next, daemon::url, onPlay = { onPlay(next.key, null) })
          Spacer(Modifier.height(16.dp))
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.focusRestorer()) {
          items(seasons.size) { i ->
            val s = seasons[i]
            TabPill(
              stringResource(R.string.season_n, s.season),
              selected = s.season == season,
              onClick = { picked = s.season },
            )
          }
        }
        Spacer(Modifier.height(10.dp))
        val eps = seasons.firstOrNull { it.season == season }?.episodes ?: emptyList()
        LazyColumn(contentPadding = PaddingValues(bottom = PageY), modifier = Modifier.weight(1f).focusRestorer()) {
          items(eps.size, key = { eps[it].key }) { i ->
            val e = eps[i]
            EpisodeRow(
              e,
              still = e.still?.let(daemon::url),
              onDisk = e.key in owned,
              mark = watch?.partway(imdbId, e.key),
              watched = e.key in watchedKeys,
              nextUp = e.key == target,
              onPlay = { onPlay(e.key, null) },
              onMenu = { menu = e },
            )
          }
        }
      }
    }
    if (titleMenu)
      ActionSheet(
        title = title,
        subtitle = null,
        onDismiss = { titleMenu = false },
        actions =
          listOfNotNull(
            if (!allWatched)
              stringResource(if (kind == "movie") R.string.mark_watched else R.string.mark_all_watched) to
                {
                  titleMenu = false
                  act {
                    if (kind == "movie") daemon.setWatched(imdbId, "movie", true) else daemon.markTitle(imdbId, true)
                  }
                }
            else null,
            if (watchedKeys.isNotEmpty() || partway != null)
              stringResource(R.string.mark_unwatched) to
                {
                  titleMenu = false
                  act {
                    if (kind == "movie") daemon.setWatched(imdbId, "movie", false) else daemon.markTitle(imdbId, false)
                  }
                }
            else null,
          ),
      )
    menu?.let { e ->
      val row = watch?.rows?.firstOrNull { it.imdbId == imdbId && it.key == e.key }
      ActionSheet(
        title = e.title ?: episodeLabel(e.key),
        subtitle = episodeLabel(e.key),
        onDismiss = { menu = null },
        actions =
          listOfNotNull(
            if (e.key in owned)
              stringResource(R.string.play) to
                {
                  menu = null
                  onPlay(e.key, null)
                }
            else null,
            if (row?.watched != true)
              stringResource(R.string.mark_watched) to
                {
                  menu = null
                  act { daemon.setWatched(imdbId, e.key, true) }
                }
            else null,
            if (row != null && (row.watched || row.position > 0))
              (if (row.watched) stringResource(R.string.mark_unwatched) else stringResource(R.string.reset_progress)) to
                {
                  menu = null
                  act { daemon.setWatched(imdbId, e.key, false) }
                }
            else null,
          ),
      )
    }
  }
}

// The marks in the order the person keeps them (Settings → General on the web).
@Composable
private fun RatingsRow(r: Ratings?, order: List<String>?) {
  val shown =
    (order ?: RATING_SOURCES).filter { s ->
      when (s) {
        "imdb" -> r?.imdb != null
        "rottenTomatoes" -> r?.rottenTomatoes != null
        "tmdb" -> r?.tmdb != null
        else -> false
      }
    }
  if (shown.isEmpty() || r == null) return
  Spacer(Modifier.height(14.dp))
  Row(verticalAlignment = Alignment.CenterVertically) {
    shown.forEachIndexed { i, s ->
      if (i > 0) Spacer(Modifier.width(16.dp))
      when (s) {
        "imdb" -> {
          ImdbMark()
          Spacer(Modifier.width(6.dp))
          Text("%.1f".format(r.imdb), style = MaterialTheme.typography.labelMedium)
        }
        "rottenTomatoes" -> {
          RtMark(r.rottenTomatoes ?: 0.0)
          Spacer(Modifier.width(6.dp))
          Text("${r.rottenTomatoes?.toInt()}%", style = MaterialTheme.typography.labelMedium)
        }
        else -> {
          TmdbMark()
          Spacer(Modifier.width(6.dp))
          Text("%.1f".format(r.tmdb), style = MaterialTheme.typography.labelMedium)
        }
      }
    }
  }
}

@Composable
private fun Still(src: String?, modifier: Modifier = Modifier) {
  Box(modifier.aspectRatio(16f / 9f).clip(MaterialTheme.shapes.small).background(Palette.muted)) {
    if (src != null)
      AsyncImage(
        model = src,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = Modifier.fillMaxSize(),
      )
  }
}

// TitlePage.tsx NextUp: the episode to watch next with what it takes to choose it.
@Composable
private fun NextUp(e: Episode, url: (String) -> String, onPlay: () -> Unit) {
  Surface(
    onClick = onPlay,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Palette.card.copy(alpha = 0.4f),
        focusedContainerColor = Palette.accent,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.foreground,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.01f),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
      Still(e.still?.let(url), Modifier.width(200.dp))
      Spacer(Modifier.width(16.dp))
      Column(Modifier.weight(1f)) {
        Text(
          stringResource(R.string.next_up).uppercase(),
          style = MaterialTheme.typography.labelSmall,
          color = Palette.mutedForeground,
        )
        Spacer(Modifier.height(2.dp))
        Text(
          dots(listOfNotNull(episodeLabel(e.key), e.title).joinToString(" · ")),
          style = MaterialTheme.typography.titleMedium,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        Text(
          dots(listOfNotNull(e.aired, runtime(e.runtimeMin)).joinToString("  ·  ")),
          style = MaterialTheme.typography.bodySmall,
          color = Palette.mutedForeground,
        )
        if (e.overview != null) {
          Spacer(Modifier.height(6.dp))
          Text(
            e.overview,
            style = MaterialTheme.typography.bodySmall,
            color = Palette.foreground.copy(alpha = 0.85f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
    }
  }
}

// Seasons.tsx's episode line: still, number, name, aired; on disk plays,
// missing is dimmed. The overview unfolds under the focused row; a long
// press is the row's ⋯ menu.
@Composable
private fun EpisodeRow(
  e: Episode,
  still: String?,
  onDisk: Boolean,
  mark: WatchView?,
  watched: Boolean,
  nextUp: Boolean,
  onPlay: () -> Unit,
  onMenu: () -> Unit,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  Surface(
    onClick = onPlay,
    onLongClick = onMenu,
    enabled = onDisk,
    interactionSource = interaction,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Color.Transparent,
        focusedContainerColor = Palette.accent,
        disabledContainerColor = Color.Transparent,
        contentColor = if (onDisk) Palette.foreground else Palette.mutedForeground.copy(alpha = 0.6f),
        focusedContentColor = Palette.foreground,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.01f),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(
      Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Still(still, Modifier.width(96.dp))
      Spacer(Modifier.width(12.dp))
      Text(
        "%d".format(e.episode),
        style = MaterialTheme.typography.labelLarge,
        color = Palette.mutedForeground,
        modifier = Modifier.width(28.dp),
      )
      Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(
            e.title ?: e.key,
            style = MaterialTheme.typography.titleMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
          if (nextUp) {
            Spacer(Modifier.width(8.dp))
            Text(
              stringResource(R.string.next_up).uppercase(),
              style = MaterialTheme.typography.labelSmall,
              color = Palette.primary,
            )
          }
        }
        Text(
          dots(
            listOfNotNull(
                e.aired,
                runtime(e.runtimeMin),
                when {
                  watched -> stringResource(R.string.watched)
                  mark?.duration != null ->
                    stringResource(R.string.percent_watched, (100 * mark.position / mark.duration).toInt())
                  e.active -> stringResource(R.string.downloading)
                  !onDisk && e.aired != null -> stringResource(R.string.missing)
                  !onDisk -> stringResource(R.string.not_aired)
                  else -> null
                },
              )
              .joinToString("  ·  ")
          ),
          style = MaterialTheme.typography.bodySmall,
          color = Palette.mutedForeground,
        )
        if (focused && e.overview != null) {
          Spacer(Modifier.height(4.dp))
          Text(
            e.overview,
            style = MaterialTheme.typography.bodySmall,
            color = Palette.foreground.copy(alpha = 0.8f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
      if (mark?.duration != null)
        Box(Modifier.width(80.dp).height(3.dp).background(Color.White.copy(alpha = 0.3f))) {
          Box(
            Modifier.fillMaxWidth((mark.position / mark.duration).toFloat().coerceIn(0f, 1f))
              .height(3.dp)
              .background(Palette.primary)
          )
        }
    }
  }
}
