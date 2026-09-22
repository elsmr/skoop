package io.github.elsmr.skoop.ui

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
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
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.Settings
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.Device
import io.github.elsmr.skoop.net.LibraryRow
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.Quick
import io.github.elsmr.skoop.net.Sort
import io.github.elsmr.skoop.net.WatchState
import io.github.elsmr.skoop.net.continueWatching
import io.github.elsmr.skoop.net.targetKey
import io.github.elsmr.skoop.net.view
import kotlinx.coroutines.launch

// The pages, in the order they sit in the nav; a page change slides in from the side it is on.
enum class Page(@StringRes val label: Int, val kind: String? = null) {
  Search(R.string.search),
  Home(R.string.home, "all"),
  Movies(R.string.movies, "movie"),
  Shows(R.string.shows, "show"),
  Settings(R.string.settings),
}

// The Android TV home, for skoop's library: a nav of pages across the top that
// switches on focus, and under it rows of landscape cards. The nav scrolls away
// with the rows and is back whenever a page's top is. What is shown comes from
// `live`, so a download that finishes appears on its own.
@Composable
fun HomeScreen(live: Live, daemon: Daemon, device: Device, onOpen: (String) -> Unit, onSignedOut: () -> Unit) {
  val rows by live.rows.collectAsStateWithLifecycle()
  val watch by live.watch.collectAsStateWithLifecycle()
  val snap by live.snapshot.collectAsStateWithLifecycle()
  val error by live.error.collectAsStateWithLifecycle()
  var page by rememberSaveable { mutableStateOf(Page.Home) }
  var q by rememberSaveable { mutableStateOf("") }
  var menuFor by remember { mutableStateOf<Pair<LibraryRow, Boolean>?>(null) }
  var scrolled by remember { mutableIntStateOf(0) }
  val scope = rememberCoroutineScope()
  val all = rows ?: emptyList()

  // Where DOWN from the nav lands on each page: the first card, the search field,
  // the sign-out button. The first card also takes the remote once there is one;
  // after that focus goes where the viewer put it.
  val entry = remember { FocusRequester() }
  var landed by remember { mutableStateOf(false) }
  LaunchedEffect(all.isNotEmpty()) {
    if (!landed && all.isNotEmpty()) landed = runCatching { entry.requestFocus() }.isSuccess
  }
  val card: @Composable (LibraryRow, Boolean, FocusRequester?) -> Unit = { t, inResume, fr ->
    TitleCard(
      t,
      watch,
      snap,
      onOpen = { onOpen(t.imdbId) },
      onMenu = { menuFor = t to inResume },
      focusRequester = fr,
    )
  }

  Box(Modifier.fillMaxSize()) {
    AnimatedContent(
      targetState = page,
      transitionSpec = {
        val dir = if (targetState.ordinal > initialState.ordinal) 1 else -1
        (fadeIn(tween(220)) + slideInHorizontally(tween(320)) { dir * it / 12 }) togetherWith
          (fadeOut(tween(180)) + slideOutHorizontally(tween(320)) { -dir * it / 12 })
      },
      label = "page",
      modifier = Modifier.fillMaxSize(),
    ) { p ->
      when (p) {
        Page.Home,
        Page.Movies,
        Page.Shows -> {
          val kind = p.kind ?: "all"
          val shelves = shelvesFor(all, watch, kind)
          if (rows != null && shelves.isEmpty()) {
            LaunchedEffect(Unit) { scrolled = 0 }
            Empty(error ?: stringResource(R.string.nothing_here_yet), Modifier.padding(top = NavHeight))
          } else Shelves(shelves, first = entry, onScroll = { scrolled = it }) { t, s, fr -> card(t, s.resume, fr) }
        }
        Page.Search -> {
          LaunchedEffect(Unit) { scrolled = 0 }
          SearchPage(all, watch, q, onQuery = { q = it }, entry, Modifier.padding(top = NavHeight)) { t ->
            card(t, false, null)
          }
        }
        Page.Settings -> {
          LaunchedEffect(Unit) { scrolled = 0 }
          Box(Modifier.padding(top = NavHeight)) { SettingsScreen(daemon, device, onSignedOut, entry) }
        }
      }
    }
    val navPx = with(LocalDensity.current) { NavHeight.roundToPx() }
    val lift = scrolled.coerceAtMost(navPx)
    Nav(
      page,
      onPage = { page = it },
      down = entry,
      modifier =
        Modifier.graphicsLayer {
          translationY = -lift.toFloat()
          alpha = 1f - lift.toFloat() / navPx
        },
    )
  }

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

// The rows a page shows. Continue watching leads when there is something to
// pick up; Recently added and Top rated are capped so they stay rows rather
// than the whole library twice; the library itself follows, A–Z.
@Composable
private fun shelvesFor(all: List<LibraryRow>, watch: WatchState?, kind: String): List<Shelf> {
  val resume = remember(all, watch, kind) { continueWatching(all, watch).filter { kind == "all" || it.kind == kind } }
  val added =
    remember(all, kind) { view(all, kind, "", Sort.Added, Quick(), null).filter { it.addedAt != null }.take(20) }
  val rated =
    remember(all, kind) {
      view(all, kind, "", Sort.Imdb, Quick(), null).filter { it.item?.ratings?.imdb != null }.take(20)
    }
  val az = remember(all) { view(all, "all", "", Sort.Title, Quick(), null) }
  val tail =
    when (kind) {
      "movie" -> listOf(Shelf(stringResource(R.string.all_movies), az.filter { it.kind == "movie" }))
      "show" -> listOf(Shelf(stringResource(R.string.all_shows), az.filter { it.kind == "show" }))
      else ->
        listOf(
          Shelf(stringResource(R.string.movies), az.filter { it.kind == "movie" }),
          Shelf(stringResource(R.string.shows), az.filter { it.kind == "show" }),
        )
    }
  return (listOf(
      Shelf(stringResource(R.string.continue_watching), resume, resume = true),
      Shelf(stringResource(R.string.recently_added), added),
      Shelf(stringResource(R.string.top_rated), rated),
    ) + tail)
    .filter { it.items.isNotEmpty() }
}

private val NavHeight = PageY * 2 + BarHeight

@Composable
private fun Empty(text: String, modifier: Modifier = Modifier) =
  Text(
    text,
    style = MaterialTheme.typography.bodyLarge,
    color = Palette.mutedForeground,
    modifier = modifier.padding(horizontal = PageX, vertical = 40.dp),
  )

// Logo at the left, Search and the pages as one group in the centre, Settings at
// the right. A pill switches the page as it takes focus, as the Android TV home
// does; coming up from a page lands on that page's pill, not the nearest one.
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun Nav(page: Page, onPage: (Page) -> Unit, down: FocusRequester, modifier: Modifier = Modifier) {
  val pills = remember { Page.entries.associateWith { FocusRequester() } }
  Row(
    modifier
      .fillMaxWidth()
      .padding(horizontal = PageX, vertical = PageY)
      .height(BarHeight)
      // DOWN is told where to go: the default search does not find its way into the rows.
      .focusProperties {
        enter = { pills.getValue(page) }
        this.down = down
      }
      .focusGroup(),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Logo(32.dp)
    Spacer(Modifier.weight(1f))
    IconPill(
      Lucide.Search,
      stringResource(R.string.search),
      onClick = { onPage(Page.Search) },
      selected = page == Page.Search,
      // Nothing focusable sits beyond the ends of the row; without this LEFT would drop into the page.
      modifier =
        Modifier.focusRequester(pills.getValue(Page.Search))
          .onFocusChanged { if (it.isFocused) onPage(Page.Search) }
          .focusProperties { left = FocusRequester.Cancel },
    )
    Spacer(Modifier.width(8.dp))
    Page.entries
      .filter { it.kind != null }
      .forEach { p ->
        TabPill(
          stringResource(p.label),
          selected = page == p,
          onClick = { onPage(p) },
          modifier = Modifier.focusRequester(pills.getValue(p)).onFocusChanged { if (it.isFocused) onPage(p) },
        )
        Spacer(Modifier.width(4.dp))
      }
    Spacer(Modifier.weight(1f))
    IconPill(
      Lucide.Settings,
      stringResource(R.string.settings),
      onClick = { onPage(Page.Settings) },
      selected = page == Page.Settings,
      // The glyph, not the pill's padding, sits on the margin, as the logo's ink does on the left.
      modifier =
        Modifier.offset(x = 8.dp)
          .focusRequester(pills.getValue(Page.Settings))
          .onFocusChanged { if (it.isFocused) onPage(Page.Settings) }
          .focusProperties { right = FocusRequester.Cancel },
    )
  }
}

// A title field and, under it, everything that matches, A–Z, four across.
@Composable
private fun SearchPage(
  all: List<LibraryRow>,
  watch: WatchState?,
  q: String,
  onQuery: (String) -> Unit,
  entry: FocusRequester,
  modifier: Modifier = Modifier,
  card: @Composable (LibraryRow) -> Unit,
) {
  val shown = remember(all, q, watch) { view(all, "all", q, Sort.Title, Quick(), watch) }
  Column(modifier.fillMaxSize()) {
    SearchField(q, onQuery, Modifier.padding(horizontal = PageX).width(360.dp), pill = entry)
    Spacer(Modifier.height(20.dp))
    if (shown.isEmpty()) Empty(stringResource(R.string.nothing_matches))
    else
      LazyVerticalGrid(
        columns = GridCells.Fixed(4),
        contentPadding = PaddingValues(start = PageX, end = PageX, top = 12.dp, bottom = 200.dp),
        horizontalArrangement = Arrangement.spacedBy(CardGap),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = Modifier.fillMaxSize().focusGroup().focusRestorer(),
      ) {
        items(shown.size, key = { shown[it].imdbId }) { i -> card(shown[i]) }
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
fun TabPill(
  label: String,
  selected: Boolean,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  icon: String? = null,
) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = if (selected) Raised else Color.Transparent,
        focusedContainerColor = Palette.foreground,
        contentColor = if (selected) Palette.foreground else Palette.mutedForeground,
        focusedContentColor = Palette.background,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = modifier,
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
// `selected` is the web's raised surface.
@Composable
fun IconPill(
  icon: ImageVector,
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
        containerColor = if (selected) Raised else Color.Transparent,
        focusedContainerColor = Palette.foreground,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.background,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = modifier,
  ) {
    Box(Modifier.size(32.dp), contentAlignment = Alignment.Center) {
      Icon(icon, contentDescription = label, modifier = Modifier.size(16.dp))
    }
  }
}
