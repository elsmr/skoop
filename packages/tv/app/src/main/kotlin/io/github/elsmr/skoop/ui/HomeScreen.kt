package io.github.elsmr.skoop.ui

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.Settings2
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.LibraryRow
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.Quick
import io.github.elsmr.skoop.net.Sort
import io.github.elsmr.skoop.net.continueWatching
import io.github.elsmr.skoop.net.targetKey
import io.github.elsmr.skoop.net.view
import kotlinx.coroutines.launch

enum class Tab(@StringRes val label: Int, val kind: String) {
  All(R.string.home, "all"),
  Movie(R.string.movies, "movie"),
  Show(R.string.shows, "show"),
}

private val SORT_LABEL =
  mapOf(
    Sort.Title to R.string.title,
    Sort.Year to R.string.sort_year,
    Sort.Added to R.string.recently_added,
    Sort.Imdb to R.string.sort_imdb,
    Sort.Rt to R.string.sort_rt,
  )

// App.tsx's library page for a remote: the wall, headed by a row of tabs that
// scrolls away with it; the title filter, the sort and the quick toggles live
// in a glass panel that slides in from the left on Search. Continue watching is a row
// above the wall when there is something to pick up. What is shown comes from
// `live`, so a download that finishes appears on its own.
@Composable
fun HomeScreen(live: Live, onOpen: (String) -> Unit, onSettings: () -> Unit) {
  val rows by live.rows.collectAsStateWithLifecycle()
  val watch by live.watch.collectAsStateWithLifecycle()
  val snap by live.snapshot.collectAsStateWithLifecycle()
  val error by live.error.collectAsStateWithLifecycle()
  var tab by rememberSaveable { mutableStateOf(Tab.All) }
  var q by rememberSaveable { mutableStateOf("") }
  var sort by rememberSaveable { mutableStateOf(Sort.Title) }
  var quick by remember { mutableStateOf(Quick()) }
  var menuFor by remember { mutableStateOf<Pair<LibraryRow, Boolean>?>(null) }
  var panel by rememberSaveable { mutableStateOf(false) }
  val haze = remember { HazeState() }
  val scope = rememberCoroutineScope()

  val all = rows ?: emptyList()
  val shown = remember(all, tab, q, sort, quick, watch) { view(all, tab.kind, q, sort, quick, watch) }
  val refined = q.isNotBlank() || quick != Quick()
  val resume =
    remember(all, watch) { continueWatching(all, watch) }.takeIf { tab == Tab.All && !refined } ?: emptyList()
  val groups =
    if (tab == Tab.All)
      listOf("movie" to R.string.movies, "show" to R.string.shows)
        .map { (k, l) -> Triple(k, l, shown.filter { it.kind == k }) }
        .filter { it.third.isNotEmpty() }
    else listOf(Triple(tab.kind, tab.label, shown))
  val grid = rememberLazyGridState()
  val searchButton = remember { FocusRequester() }
  // The wall is where the remote lands: the first card takes focus once there
  // is one, and DOWN from the header always goes to it.
  val first = remember { FocusRequester() }
  var landed by remember { mutableStateOf(false) }
  LaunchedEffect(shown.isNotEmpty(), resume.isNotEmpty()) {
    if (!landed && (shown.isNotEmpty() || resume.isNotEmpty())) {
      landed = runCatching { first.requestFocus() }.isSuccess
    }
  }
  val card: @Composable (LibraryRow, Boolean, FocusRequester?, Modifier) -> Unit = { t, inResume, fr, m ->
    TitleCard(
      t,
      watch,
      snap,
      onOpen = { onOpen(t.imdbId) },
      onMenu = { menuFor = t to inResume },
      modifier = m,
      focusRequester = fr,
    )
  }

  Box(Modifier.fillMaxSize()) {
    LazyVerticalGrid(
      columns = GridCells.Adaptive(CardWidth),
      state = grid,
      contentPadding = PaddingValues(horizontal = PageX, vertical = PageY),
      horizontalArrangement = Arrangement.spacedBy(20.dp),
      verticalArrangement = Arrangement.spacedBy(28.dp),
      modifier =
        Modifier.fillMaxSize()
          .then(if ("nohaze" in Perf) Modifier else Modifier.hazeSource(haze))
          .focusGroup()
          .focusRestorer(first),
    ) {
      item(span = { GridItemSpan(maxLineSpan) }, key = "bar") {
        // Logo left, Settings right, Search and the tabs in the middle; DOWN always lands on the wall.
        Row(
          Modifier.fillMaxWidth().height(BarHeight).focusProperties { down = first },
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Logo(28.dp)
          Spacer(Modifier.weight(1f))
          IconPill(
            Lucide.Search,
            stringResource(R.string.search),
            onClick = { panel = true },
            // Nothing focusable sits beyond the ends of the row; without this LEFT/RIGHT would drop to the wall.
            modifier = Modifier.focusRequester(searchButton).focusProperties { left = FocusRequester.Cancel },
            selected = refined,
          )
          Spacer(Modifier.width(8.dp))
          Tab.entries.forEach { t ->
            TabPill(stringResource(t.label), selected = tab == t, onClick = { tab = t }, scale = 1.12f)
            Spacer(Modifier.width(4.dp))
          }
          Spacer(Modifier.weight(1f))
          IconPill(
            Lucide.Settings2,
            stringResource(R.string.settings),
            onClick = onSettings,
            modifier = Modifier.focusProperties { right = FocusRequester.Cancel },
          )
        }
      }
      if (resume.isNotEmpty()) {
        item(span = { GridItemSpan(maxLineSpan) }) {
          Column {
            Heading(stringResource(R.string.continue_watching), null)
            Spacer(Modifier.height(12.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(20.dp), modifier = Modifier.focusRestorer()) {
              items(resume.size, key = { "cw-" + resume[it].imdbId }) { i ->
                card(resume[i], true, first.takeIf { i == 0 }, Modifier.width(CardWidth))
              }
            }
            Spacer(Modifier.height(12.dp))
          }
        }
      }
      groups.forEachIndexed { g, (_, label, items) ->
        if (tab == Tab.All)
          item(span = { GridItemSpan(maxLineSpan) }, key = "h-$label") { Heading(stringResource(label), items.size) }
        items(items.size, key = { items[it].imdbId }) { i ->
          val lead = g == 0 && i == 0 && resume.isEmpty()
          card(items[i], false, first.takeIf { lead }, Modifier)
        }
      }
      if (rows != null && shown.isEmpty())
        item(span = { GridItemSpan(maxLineSpan) }) {
          Text(
            error
              ?: stringResource(
                if (refined || all.isNotEmpty()) R.string.nothing_matches else R.string.nothing_here_yet
              ),
            style = MaterialTheme.typography.bodyLarge,
            color = Palette.mutedForeground,
          )
        }
    }

    FilterPanel(
      open = panel,
      onClose = {
        panel = false
        runCatching { searchButton.requestFocus() }
      },
      haze = haze,
      q = q,
      onQuery = { q = it },
      sort = sort,
      onSort = { sort = it },
      quick = quick,
      onQuick = { quick = it },
    )

    menuFor?.let { (t, inResume) ->
      val key = targetKey(t, watch)
      val row = watch?.rows?.firstOrNull { it.imdbId == t.imdbId && it.key == key }
      val series = t.kind == "show" && !inResume
      val anyWatched = watch?.rows?.any { it.imdbId == t.imdbId && it.watched } == true
      val seriesDone = anyWatched && watch?.next?.get(t.imdbId) == null
      val act = { block: suspend () -> Unit ->
        menuFor = null
        scope.launch {
          block()
          live.refreshWatch()
        }
        Unit
      }
      ActionSheet(
        title = t.title,
        subtitle = if (inResume && key != null && key != "movie") key else null,
        onDismiss = { menuFor = null },
        actions =
          listOfNotNull(
            if (series && !seriesDone)
              stringResource(R.string.mark_watched) to { act { live.daemon.markTitle(t.imdbId, true) } }
            else null,
            if (series && anyWatched)
              stringResource(R.string.mark_unwatched) to { act { live.daemon.markTitle(t.imdbId, false) } }
            else null,
            if (!series && key != null && row?.watched != true)
              stringResource(R.string.mark_watched) to { act { live.daemon.setWatched(t.imdbId, key, true) } }
            else null,
            if (!series && key != null && row != null && (row.watched || row.position > 0))
              (if (row.watched) stringResource(R.string.mark_unwatched) else stringResource(R.string.reset_progress)) to
                {
                  act { live.daemon.setWatched(t.imdbId, key, false) }
                }
            else null,
            if (inResume) stringResource(R.string.hide) to { act { live.daemon.hideResume(t.imdbId) } } else null,
          ),
      )
    }
  }
}

// Five across at 1080p: App.tsx's minmax(11rem) is 176 px at 1×; at TV
// density that is a wall of four, and 150 dp is where a title still fits its line.
private val CardWidth = 150.dp

@Composable
private fun Heading(text: String, count: Int?) {
  Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.Bottom) {
    Text(text, style = MaterialTheme.typography.titleMedium, color = Palette.mutedForeground)
    if (count != null) {
      Spacer(Modifier.width(8.dp))
      Text("$count", style = MaterialTheme.typography.labelMedium, color = Palette.mutedForeground.copy(alpha = 0.7f))
    }
  }
}

// The web's filter row as a sofa wants it: a panel over the left of the wall,
// opened from Search in the header. The title field first, then the sort and
// the quick toggles as rows. Focus stays inside until BACK closes it.
@Composable
private fun FilterPanel(
  open: Boolean,
  onClose: () -> Unit,
  haze: HazeState,
  q: String,
  onQuery: (String) -> Unit,
  sort: Sort,
  onSort: (Sort) -> Unit,
  quick: Quick,
  onQuick: (Quick) -> Unit,
) {
  val field = remember { FocusRequester() }
  BackHandler(open, onClose)
  AnimatedVisibility(
    open,
    enter = fadeIn() + slideInHorizontally { -it / 3 },
    exit = fadeOut() + slideOutHorizontally { -it / 3 },
  ) {
    LaunchedEffect(Unit) { runCatching { field.requestFocus() } }
    // Focus stays inside, as in a popover: past the edge the arrows do nothing, BACK leaves.
    Column(
      Modifier.fillMaxHeight()
        .width(PanelWidth)
        .focusProperties { onExit = { cancelFocusChange() } }
        .focusGroup()
        .glass(haze, tint = Palette.background.copy(alpha = 0.6f), radius = 48.dp)
        .padding(horizontal = 20.dp, vertical = PageY)
        .verticalScroll(rememberScrollState())
    ) {
      SearchField(q, onQuery, Modifier.fillMaxWidth(), pill = field)
      Spacer(Modifier.height(20.dp))
      PanelHeading(stringResource(R.string.sort))
      Sort.entries.forEach { s -> Option(stringResource(SORT_LABEL.getValue(s)), sort == s) { onSort(s) } }
      Spacer(Modifier.height(16.dp))
      PanelHeading(stringResource(R.string.filter))
      Option(stringResource(R.string.unwatched), quick.unwatched) { onQuick(quick.copy(unwatched = !quick.unwatched)) }
      Option("4K", quick.uhd) { onQuick(quick.copy(uhd = !quick.uhd)) }
      Option("HDR", quick.hdr) { onQuick(quick.copy(hdr = !quick.hdr)) }
    }
  }
}

private val PanelWidth = 300.dp

@Composable
private fun PanelHeading(text: String) =
  Text(
    text,
    style = MaterialTheme.typography.labelMedium,
    color = Palette.mutedForeground,
    modifier = Modifier.padding(start = 10.dp, bottom = 6.dp),
  )

// A row of the panel: the label, a check when it is the pick. Same surface as the action sheet's rows.
@Composable
private fun Option(label: String, selected: Boolean, onClick: () -> Unit) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Color.Transparent,
        focusedContainerColor = Accent,
        contentColor = if (selected) Palette.foreground else Palette.mutedForeground,
        focusedContentColor = Palette.foreground,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(
      Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Text(label, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
      if (selected) Icon(Lucide.Check, contentDescription = null, modifier = Modifier.size(14.dp))
    }
  }
}

// The web's title filter as a remote wants it: a pill until pressed, then a
// field with the keyboard up; Search or BACK closes it with the text kept, and
// the filter applies as it is typed.
@Composable
private fun SearchField(
  value: String,
  onChange: (String) -> Unit,
  modifier: Modifier = Modifier,
  pill: FocusRequester,
) {
  var editing by remember { mutableStateOf(false) }
  val field = remember { FocusRequester() }
  var opened by remember { mutableStateOf(false) }
  BackHandler(editing) { editing = false }
  LaunchedEffect(editing) {
    if (editing) {
      opened = true
      runCatching { field.requestFocus() }
    } else if (opened) runCatching { pill.requestFocus() }
  }
  Row(
    modifier.height(32.dp).border(1.dp, if (editing) Palette.ring else Palette.border, MaterialTheme.shapes.small),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (editing) {
      Icon(
        Lucide.Search,
        contentDescription = null,
        tint = Palette.mutedForeground,
        modifier = Modifier.padding(start = 8.dp).size(14.dp),
      )
      Spacer(Modifier.width(6.dp))
      BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.labelLarge.copy(color = Palette.foreground),
        cursorBrush = SolidColor(Palette.primary),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { editing = false }),
        modifier = Modifier.weight(1f).padding(end = 8.dp).focusRequester(field),
      )
    } else
      Surface(
        onClick = { editing = true },
        shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
        colors =
          ClickableSurfaceDefaults.colors(
            containerColor = Color.Transparent,
            focusedContainerColor = Palette.accent,
            contentColor = if (value.isEmpty()) Palette.mutedForeground else Palette.foreground,
            focusedContentColor = Palette.foreground,
          ),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
        modifier = Modifier.fillMaxWidth().focusRequester(pill),
      ) {
        Row(
          Modifier.fillMaxWidth().height(32.dp).padding(horizontal = 8.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Icon(Lucide.Search, contentDescription = null, modifier = Modifier.size(14.dp))
          Spacer(Modifier.width(6.dp))
          Text(
            value.ifEmpty { stringResource(R.string.filter_by_title) },
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
  }
}

// The web's segmented tabs: muted text, the active one on a raised surface.
// Focus inverts (white on black becomes black on white) so it never reads as "selected".
@Composable
fun TabPill(label: String, selected: Boolean, onClick: () -> Unit, icon: String? = null, scale: Float = 1.04f) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = if (selected) Palette.muted else Color.Transparent,
        focusedContainerColor = Palette.foreground,
        contentColor = if (selected) Palette.foreground else Palette.mutedForeground,
        focusedContentColor = Palette.background,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = scale),
  ) {
    Row(Modifier.padding(horizontal = 10.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
      if (icon != null) {
        Text(icon, style = MaterialTheme.typography.labelMedium)
        Spacer(Modifier.width(4.dp))
      }
      Text(label, style = MaterialTheme.typography.labelLarge)
    }
  }
}

// The web's ghost icon button: foreground on nothing, the accent surface on focus.
// `selected` is the web's raised surface, used when the panel holds an active filter.
@Composable
fun IconPill(
  icon: androidx.compose.ui.graphics.vector.ImageVector,
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  selected: Boolean = false,
) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = if (selected) Palette.muted else Color.Transparent,
        focusedContainerColor = Palette.foreground,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.background,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.04f),
    modifier = modifier,
  ) {
    Box(Modifier.size(32.dp), contentAlignment = Alignment.Center) {
      Icon(icon, contentDescription = label, modifier = Modifier.size(16.dp))
    }
  }
}
