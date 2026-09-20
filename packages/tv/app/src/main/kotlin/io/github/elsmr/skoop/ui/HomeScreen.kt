package io.github.elsmr.skoop.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.focusGroup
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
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
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.LibraryRow
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.WatchState
import io.github.elsmr.skoop.net.continueWatching

enum class Tab(@StringRes val label: Int) { All(R.string.all), Movie(R.string.movies), Show(R.string.shows) }

// The library as a poster wall under a glass header, with Continue
// watching as a row above it when there is something to pick up. `known`
// is what the last visit loaded, so the wall paints before the refresh;
// `focus` is the title the viewer just came back from, which takes the remote.
@Composable
fun HomeScreen(daemon: Daemon, known: List<LibraryRow>, knownWatch: WatchState?, focus: String?, onOpen: (String) -> Unit, onLoaded: (List<LibraryRow>, WatchState?) -> Unit, onSignedOut: () -> Unit) {
  var rows by remember { mutableStateOf(known.takeIf { it.isNotEmpty() }) }
  var watch by remember { mutableStateOf(knownWatch) }
  var error by remember { mutableStateOf<String?>(null) }
  var tab by rememberSaveable { mutableStateOf(Tab.All) }
  val haze = remember { HazeState() }

  LaunchedEffect(Unit) {
    when (val r = daemon.library()) {
      is Outcome.Ok -> rows = r.value.sortedBy { it.title.lowercase() }
      // A 401 with the refresh token gone is a sign-out; with it still held it is a hiccup.
      is Outcome.Err -> if (r.status == 401 && !daemon.signedIn) onSignedOut() else error = r.message
    }
    when (val w = daemon.watch()) {
      is Outcome.Ok -> watch = w.value
      is Outcome.Err -> {}
    }
    onLoaded(rows ?: emptyList(), watch)
  }

  val all = rows ?: emptyList()
  val shown = when (tab) { Tab.All -> all; Tab.Movie -> all.filter { it.kind == "movie" }; Tab.Show -> all.filter { it.kind == "show" } }
  val resume = remember(all, watch) { continueWatching(all, watch) }
  val grid = rememberLazyGridState()
  // The wall is where the remote lands: the card just left, else the first one,
  // takes focus once there is one; DOWN from the header always goes to the first.
  val first = remember { FocusRequester() }
  val back = remember { FocusRequester() }
  var landed by remember { mutableStateOf(false) }
  val lead = if (resume.isNotEmpty() && tab == Tab.All) 1 else 0
  LaunchedEffect(shown.isNotEmpty(), resume.isNotEmpty()) {
    if (landed || (shown.isEmpty() && resume.isEmpty())) return@LaunchedEffect
    val at = shown.indexOfFirst { it.imdbId == focus }
    if (at >= 0) grid.scrollToItem(at + lead)
    landed = (at >= 0 && runCatching { back.requestFocus() }.isSuccess) || runCatching { first.requestFocus() }.isSuccess
  }

  Box(Modifier.fillMaxSize()) {
    LazyVerticalGrid(
      columns = GridCells.Adaptive(122.dp),
      state = grid,
      contentPadding = PaddingValues(start = PageX, end = PageX, top = BarHeight + 20.dp, bottom = PageY),
      horizontalArrangement = Arrangement.spacedBy(14.dp),
      verticalArrangement = Arrangement.spacedBy(20.dp),
      modifier = Modifier.fillMaxSize().hazeSource(haze).focusGroup().focusRestorer(first),
    ) {
      if (resume.isNotEmpty() && tab == Tab.All) {
        item(span = { GridItemSpan(maxLineSpan) }) {
          Column {
            Text(stringResource(R.string.continue_watching), style = MaterialTheme.typography.titleMedium, color = Palette.mutedForeground)
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.focusRestorer()) {
              items(resume.size, key = { "cw-" + resume[it].imdbId }) { i ->
                TitleCard(resume[i], watch, onOpen = { onOpen(resume[i].imdbId) }, modifier = Modifier.width(122.dp), focusRequester = first.takeIf { i == 0 })
              }
            }
            Spacer(Modifier.height(8.dp))
          }
        }
      }
      items(shown.size, key = { shown[it].imdbId }) { i ->
        TitleCard(shown[i], watch, onOpen = { onOpen(shown[i].imdbId) }, focusRequester = if (i == 0 && lead == 0) first else back.takeIf { shown[i].imdbId == focus })
      }
      if (rows != null && shown.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
        Text(error ?: stringResource(R.string.nothing_here_yet), style = MaterialTheme.typography.bodyLarge, color = Palette.mutedForeground)
      }
    }

    GlassBar(haze, Modifier.align(Alignment.TopStart).focusProperties { down = first }) {
      Logo(28.dp)
      Spacer(Modifier.width(10.dp))
      Text(stringResource(R.string.home), style = MaterialTheme.typography.headlineSmall)
      Spacer(Modifier.width(28.dp))
      Tab.entries.forEach { t ->
        TabPill(stringResource(t.label), selected = tab == t, onClick = { tab = t })
        Spacer(Modifier.width(6.dp))
      }
      Spacer(Modifier.weight(1f))
      Text(
        if (rows == null) (error ?: stringResource(R.string.loading)) else pluralStringResource(R.plurals.n_titles, shown.size, shown.size),
        style = MaterialTheme.typography.labelMedium,
        color = Palette.mutedForeground,
      )
    }
  }
}

// The web's segmented tabs: muted text, the active one on a raised surface.
@Composable
private fun TabPill(label: String, selected: Boolean, onClick: () -> Unit) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors = ClickableSurfaceDefaults.colors(
      containerColor = if (selected) Palette.muted else Color.Transparent,
      focusedContainerColor = Palette.accent,
      contentColor = if (selected) Palette.foreground else Palette.mutedForeground,
      focusedContentColor = Palette.foreground,
    ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.04f),
  ) {
    Row(Modifier.padding(horizontal = 10.dp, vertical = 5.dp)) { Text(label, style = MaterialTheme.typography.labelLarge) }
  }
}
