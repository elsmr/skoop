package io.github.elsmr.skoop.ui

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.Settings
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.Quick
import io.github.elsmr.skoop.net.Sort
import io.github.elsmr.skoop.net.asRow
import io.github.elsmr.skoop.net.continueWatching
import io.github.elsmr.skoop.net.incoming
import io.github.elsmr.skoop.net.newEpisodes
import io.github.elsmr.skoop.net.onDisk
import io.github.elsmr.skoop.net.targetKey
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.net.view
import io.github.elsmr.skoop.wire.AddRequest
import io.github.elsmr.skoop.wire.Device
import io.github.elsmr.skoop.wire.LibraryRow
import io.github.elsmr.skoop.wire.SearchHit
import java.time.Instant
import kotlin.math.abs
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The pages, in the order they sit in the nav.
enum class Page(@StringRes val label: Int, val kind: String? = null) {
  Search(R.string.search),
  Home(R.string.home, "all"),
  Movies(R.string.movies, "movie"),
  Series(R.string.series, "series"),
  Settings(R.string.settings),
}

// The Android TV home, for Skoop's library: a nav of pages across the top that
// switches on focus, and under it rows of landscape cards, all one scrolling
// column. What is shown comes from `live`, so a download that finishes appears
// on its own.
@Composable
fun HomeScreen(
  live: Live,
  device: Device,
  onOpen: (Hero) -> Unit,
  onPlay: (imdbId: String, key: String, title: String) -> Unit,
  onSignedOut: () -> Unit,
) {
  val rows by live.rows.collectAsStateWithLifecycle()
  val watch by live.watch.collectAsStateWithLifecycle()
  val snap by live.snapshot.collectAsStateWithLifecycle()
  val error by live.error.collectAsStateWithLifecycle()
  val prefs by live.prefs.collectAsStateWithLifecycle()
  var page by rememberSaveable { mutableStateOf(Page.Home) }
  // The page under the nav, which trails `page` by the slide between them.
  var shown by rememberSaveable { mutableStateOf(page) }
  var q by rememberSaveable { mutableStateOf("") }
  var menuFor by remember { mutableStateOf<Pair<LibraryRow, Boolean>?>(null) }
  var quick by remember { mutableStateOf<SearchHit?>(null) }
  // A catalogue title on its way in from the sheet; a second press waits for it.
  var adding by remember { mutableStateOf<String?>(null) }
  val scope = rememberCoroutineScope()
  val context = LocalContext.current
  val downloads = snap?.downloads.orEmpty()
  val all = remember(rows, downloads) { rows?.let { it + incoming(it, downloads) }.orEmpty() }

  // Search.tsx: the catalogue is asked for once the typing pauses, only by someone who may add,
  // and leaves out what is here, as it is now: an added title moves to the library row once it lands.
  // The answer before stays up while the next is on its way; a failed one is not kept.
  val canAdd by live.canAdd.collectAsStateWithLifecycle()
  val streams by live.streams.collectAsStateWithLifecycle()
  val found by live.found.collectAsStateWithLifecycle()
  val term = q.trim()
  val asking = canAdd && term.length >= 2
  LaunchedEffect(term, asking) {
    if (!asking || found?.first == term) return@LaunchedEffect
    delay(300)
    when (val r = live.daemon.search(term)) {
      is Outcome.Ok -> live.found.value = term to r.value.filter { !it.inLibrary }
      is Outcome.Err -> say(context, r.message)
    }
  }
  val here = remember(all) { all.map { it.imdbId }.toSet() }
  val toAdd = if (asking) found?.second.orEmpty().filter { it.imdbId !in here } else emptyList()
  val searching = asking && found?.first != term
  val catalogue = toAdd.associateBy { it.imdbId }

  // The first row takes the remote once there is one; after that focus goes where
  // the viewer put it. The row is composed a frame after the data lands, hence the wait.
  // Coming back from a title lands on `last` instead: the row left from.
  val landing = remember { FocusRequester() }
  var last by rememberSaveable { mutableStateOf<String?>(null) }
  var landed by remember { mutableStateOf(false) }
  val anything = all.isNotEmpty() || toAdd.isNotEmpty()
  LaunchedEffect(anything) {
    if (landed || !anything) return@LaunchedEffect
    repeat(5) {
      withFrameNanos {}
      if (runCatching { landing.requestFocus() }.getOrDefault(false)) {
        landed = true
        return@LaunchedEffect
      }
    }
  }
  val card: @Composable (LibraryRow, Boolean, Modifier) -> Unit = { t, inResume, m ->
    TitleCard(
      t,
      watch,
      snap,
      prefs.ratings,
      onOpen = onOpen,
      onMenu = { catalogue[t.imdbId]?.let { quick = it } ?: run { menuFor = t to inResume } },
      modifier = m,
      resume = inResume,
    )
  }

  // A page change crossfades: the old page slides away from the side the remote moved to
  // while the new one slides in from it, and the nav's shape slides along. The column draws
  // one page at a time, so the old one leaves as a picture of it (`ghost`), taken from the
  // layer the column records itself into on every draw anyway.
  // The new page's first composition is a long frame on the box, and any animation running
  // through it stutters. So it comes first, hidden behind the picture, and everything moves
  // only once it is done: a beat of latency rather than a hitch in the middle.
  val reach = with(LocalDensity.current) { 48.dp.toPx() }
  val slide = remember { Animatable(0f) }
  val shot = rememberGraphicsLayer()
  var ghost by remember { mutableStateOf<ImageBitmap?>(null) }
  val gone = remember { Animatable(1f) }
  var away by remember { mutableFloatStateOf(0f) }
  var navBottom by remember { mutableFloatStateOf(0f) }
  var settling by remember { mutableStateOf(false) }
  var inNav by remember { mutableStateOf(false) }
  // Taking the picture blocks the main thread for a frame or two (Bitmap.createBitmap of a
  // Picture), so it is taken ahead, while the remote sits in the nav and the page is still:
  // once the card it left has settled, and again after each change. Nothing is drawn while the
  // splash screen is up, and toImageBitmap throws on a layer that was never drawn.
  var ready by remember { mutableStateOf<ImageBitmap?>(null) }
  LaunchedEffect(inNav, shown, settling, all) {
    ready = null
    if (!inNav || settling) return@LaunchedEffect
    delay(350)
    ready = shot.takeIf { it.size != IntSize.Zero }?.toImageBitmap()
  }
  LaunchedEffect(page) {
    if (page == shown) {
      // The remote came back to the page shown before it had gone: it slides home.
      ghost = null
      slide.animateTo(0f, spring(dampingRatio = 1f, stiffness = Spring.StiffnessLow))
      settling = false
      return@LaunchedEffect
    }
    val side = if (page > shown) reach else -reach
    ghost = ready ?: shot.takeIf { it.size != IntSize.Zero }?.toImageBitmap()
    settling = true
    away = -side
    gone.snapTo(0f)
    slide.snapTo(side)
    // The nav's shape follows `shown` too, so it waits out the long frame with the page.
    shown = page
    // The composition runs in this frame, after the wait; the animations' first frame is the next.
    withFrameNanos {}
    coroutineScope {
      // Mostly gone in the first half of its fade, so the old page never lingers over the new.
      // Springs without bounce: the offset drives the fade too, and an overshoot would dip it.
      launch { gone.animateTo(1f, spring(dampingRatio = 1f, stiffness = Spring.StiffnessMediumLow)) }
      delay(90)
      slide.animateTo(0f, spring(dampingRatio = 1f, stiffness = Spring.StiffnessLow))
    }
    ghost = null
    settling = false
  }
  val column = Modifier.drawWithContent {
    shot.record { this@drawWithContent.drawContent() }
    drawLayer(shot)
    ghost?.let { g ->
      clipRect(top = navBottom) { translate(left = away * gone.value) { drawImage(g, alpha = 1f - gone.value) } }
    }
  }
  // Per-draw alpha rather than an offscreen buffer: the buffer is clipped to the row's bounds,
  // and a shelf draws its heading above them (Shelf's `shift`).
  val paged = Modifier.graphicsLayer {
    translationX = slide.value
    alpha = 1f - abs(slide.value) / reach
    compositingStrategy = CompositingStrategy.ModulateAlpha
  }

  val kind = shown.kind ?: "all"
  val follows = snap?.follows
  // Continue watching, as Home on the web has it: what was started, then the shows with something new.
  val resume =
    remember(all, watch, follows) {
      val started = continueWatching(all, watch)
      val fresh = watch?.let { newEpisodes(all, it, follows.orEmpty(), Instant.now()) }.orEmpty()
      started + fresh.filter { it !in started }
    }
  val getting =
    remember(all, downloads) {
      val ids = downloads.filter { it.state == "downloading" }.map { it.imdbId }.toSet()
      all.filter { it.imdbId in ids }
    }
  val ofKind = { t: LibraryRow -> kind == "all" || t.kind == kind }
  val shelves = shelvesFor(all, resume.filter(ofKind), getting.filter(ofKind), kind)
  val matched = remember(all, q, watch) { view(all, "all", q, Sort.Title, Quick(), watch) }
  // Search.tsx's groups as rows: what is here (with nothing typed, what Home leads with), then what could be.
  val mine =
    if (term.isEmpty()) listOfNotNull(shelves.firstOrNull())
    else listOf(Shelf(stringResource(R.string.in_your_library), matched))
  val searched =
    (mine + Shelf(stringResource(R.string.add_to_your_library), toAdd.map { it.asRow() })).filter {
      it.items.isNotEmpty()
    }
  val nav = remember { FocusRequester() }
  // The button goes with the page it is on, so the remote moves to the nav, which lands on Search.
  val toSearch = {
    page = Page.Search
    scope.launch {
      withFrameNanos {}
      runCatching { nav.requestFocus() }
    }
    Unit
  }
  // A shelf's empty caption slot is the space under it; Settings spaces its own sections.
  // Pinned, the button of an empty Home would scroll the nav away.
  val pin = shown != Page.Settings && (shown != Page.Home || shelves.isNotEmpty())
  HomeColumn(column, gap = if (shown == Page.Settings) ShelfGap else 0.dp, pin = pin) {
    item(key = "nav") {
      Nav(
        page,
        shown,
        onPage = { page = it },
        modifier =
          Modifier.focusRequester(nav)
            .onPlaced { navBottom = it.positionInParent().y + it.size.height }
            .onFocusChanged { inNav = it.hasFocus },
      )
    }
    when (shown) {
      Page.Home,
      Page.Movies,
      Page.Series ->
        if (shelves.isEmpty())
          item {
            if (rows == null) error?.let { Empty(it, paged) }
            else if (shown == Page.Home) EmptyLibrary(canAdd, inNav, onAdd = toSearch, paged)
            else Empty(stringResource(R.string.nothing_here_yet), paged)
          }
        else
          shelves(shelves, kind, landing, last, onLast = { last = it }, paged, settling, inRows = !inNav) { t, s, m ->
            card(t, s.resume, m)
          }
      Page.Search -> {
        item(key = "search") {
          SearchField(
            q,
            // Someone typing has the remote where they want it; results must not take it.
            onChange = {
              q = it
              landed = true
            },
            placeholder =
              stringResource(if (canAdd) R.string.search_library_and_catalogue else R.string.filter_by_title),
            paged.padding(start = PageX, end = PageX, top = ShelfGap, bottom = ShelfGap).fillMaxWidth(),
          )
        }
        if (searched.isEmpty() && term.isNotEmpty() && !searching)
          item {
            Empty(
              stringResource(if (canAdd) R.string.search_nothing else R.string.search_nothing_viewer, term),
              paged,
            )
          }
        else
          shelves(searched, "search", landing, last, onLast = { last = it }, paged, settling, inRows = !inNav) { t, s, m
            ->
            card(t, s.resume, m)
          }
      }
      Page.Settings -> item(key = "settings") { Box(paged) { SettingsScreen(live, device, onSignedOut) } }
    }
  }

  menuFor?.let { (t, inResume) ->
    val key = targetKey(t, watch)
    val row = watch?.rows?.firstOrNull { it.imdbId == t.imdbId && it.key == key }
    val series = t.kind == "series" && !inResume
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

  // A catalogue card's long press: Search.tsx's CatalogueActions. OK on the card opens the title page instead.
  quick?.let { h ->
    ActionSheet(
      title = h.title,
      subtitle =
        listOfNotNull(stringResource(if (h.kind == "series") R.string.series else R.string.movie), h.year?.toString())
          .joinToString(" · "),
      onDismiss = { quick = null },
      actions =
        listOfNotNull(
          if (streams)
            stringResource(R.string.play_now) to
              {
                quick = null
                if (adding == null) {
                  adding = h.imdbId
                  scope.launch {
                    when (val d = live.daemon.item(h.imdbId)) {
                      is Outcome.Ok -> playNowFor(live, d.value, context) { key -> onPlay(h.imdbId, key, h.title) }
                      is Outcome.Err -> say(context, d.message)
                    }
                    adding = null
                  }
                }
              }
          else null,
          stringResource(R.string.add_to_library) to
            {
              quick = null
              if (adding == null) {
                adding = h.imdbId
                scope.launch {
                  when (val r = live.daemon.add(AddRequest(h.imdbId))) {
                    is Outcome.Ok -> reportAdd(context, r.value)
                    is Outcome.Err -> say(context, r.message)
                  }
                  adding = null
                }
              }
            },
        ),
    )
  }
}

// The rows a page shows. Continue watching leads when there is something to
// pick up, then what is on its way; Recently added and Top rated are capped so they stay rows rather
// than the whole library twice; the library itself follows, A–Z.
@Composable
private fun shelvesFor(
  all: List<LibraryRow>,
  resume: List<LibraryRow>,
  getting: List<LibraryRow>,
  kind: String,
): List<Shelf> {
  val added =
    remember(all, kind) { view(all, kind, "", Sort.Added, Quick(), null).filter { it.addedAt != null }.take(20) }
  val rated =
    remember(all, kind) {
      view(all, kind, "", Sort.Imdb, Quick(), null).filter { it.onDisk && it.item?.ratings?.imdb != null }.take(20)
    }
  val az = remember(all) { view(all, "all", "", Sort.Title, Quick(), null) }
  val tail =
    when (kind) {
      "movie" -> listOf(Shelf(stringResource(R.string.all_movies), az.filter { it.kind == "movie" }))
      "series" -> listOf(Shelf(stringResource(R.string.all_series), az.filter { it.kind == "series" }))
      else ->
        listOf(
          Shelf(stringResource(R.string.movies), az.filter { it.kind == "movie" }),
          Shelf(stringResource(R.string.series), az.filter { it.kind == "series" }),
        )
    }
  return (listOf(
      Shelf(stringResource(R.string.continue_watching), resume, resume = true),
      Shelf(stringResource(R.string.downloading), getting),
      Shelf(stringResource(R.string.recently_added), added),
      Shelf(stringResource(R.string.top_rated), rated),
    ) + tail)
    .filter { it.items.isNotEmpty() }
}

@Composable
private fun Empty(text: String, modifier: Modifier = Modifier) =
  Text(
    text,
    style = MaterialTheme.typography.bodyLarge,
    color = Palette.mutedForeground,
    modifier = modifier.padding(horizontal = PageX, vertical = 40.dp),
  )

// Home.tsx's EmptyState: what is missing and, for someone who may add, the way to it.
@Composable
private fun EmptyLibrary(canAdd: Boolean, inNav: Boolean, onAdd: () -> Unit, modifier: Modifier = Modifier) {
  val add = remember { FocusRequester() }
  // The remote starts on the button, but is not taken out of the nav.
  LaunchedEffect(canAdd) { if (canAdd && !inNav) runCatching { add.requestFocus() } }
  Column(modifier.padding(horizontal = PageX, vertical = 40.dp)) {
    Text(stringResource(R.string.nothing_in_library_yet), style = MaterialTheme.typography.titleLarge)
    if (canAdd) {
      Spacer(Modifier.height(6.dp))
      Text(
        stringResource(R.string.home_empty),
        style = MaterialTheme.typography.bodyLarge,
        color = Palette.mutedForeground,
      )
      Spacer(Modifier.height(20.dp))
      SkoopButton(
        stringResource(R.string.add_a_title),
        icon = Lucide.Plus,
        onClick = onAdd,
        modifier = Modifier.focusRequester(add),
      )
    }
  }
}

// Logo at the left, Search and the pages as one group in the centre, Settings at
// the right. A pill switches the page as it takes focus, as the Android TV home
// does; coming up from a page lands on that page's pill, not the nearest one.
// `page` is where the remote is, `shown` what is drawn under the nav; the selection follows `shown`.
@Composable
private fun Nav(page: Page, shown: Page, onPage: (Page) -> Unit, modifier: Modifier = Modifier) {
  val pills = remember { Page.entries.associateWith { FocusRequester() } }
  var browsing by remember { mutableStateOf(false) }
  val grow by animateFloatAsState(if (browsing) 1.1f else 1f, label = "nav")
  // The selected page's backdrop is one shape that slides and resizes between the pills,
  // white while the remote is in the group and the accent fill when it is not. Settings, off at
  // the right, keeps its own; heading there the shape runs to the group's end and fades.
  val slots = remember { mutableStateMapOf<Page, Rect>() }
  val slot = remember { Animatable(Rect.Zero, Rect.VectorConverter) }
  val target = slots[if (shown == Page.Settings) Page.Series else shown]
  LaunchedEffect(target) {
    val to = target ?: return@LaunchedEffect
    if (slot.value == Rect.Zero) slot.snapTo(to) else slot.animateTo(to, glide())
  }
  val fill by animateColorAsState(if (browsing) Palette.foreground else Palette.accent, glide(), label = "fill")
  val there by animateFloatAsState(if (shown == Page.Settings) 0f else 1f, glide(), label = "there")
  // The text turns with the shape arriving under it rather than ahead of it.
  @Composable
  fun ink(p: Page) =
    animateColorAsState(
        when {
          shown != p -> Palette.mutedForeground
          browsing -> Palette.background
          else -> Palette.foreground
        },
        glide(),
        label = "ink",
      )
      .value
  val placed = { p: Page -> Modifier.onPlaced { slots[p] = Rect(it.positionInParent(), it.size.toSize()) } }
  Row(
    modifier
      .fillMaxWidth()
      .padding(horizontal = PageX, vertical = PageY)
      .height(BarHeight)
      .focusProperties { onEnter = { pills.getValue(page).requestFocus() } }
      .focusGroup(),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Logo(32.dp)
    Spacer(Modifier.weight(1f))
    Row(
      Modifier.onFocusChanged { browsing = it.hasFocus }
        .graphicsLayer {
          scaleX = grow
          scaleY = grow
        }
        .drawBehind {
          val r = slot.value
          if (r != Rect.Zero)
            drawRoundRect(fill.copy(alpha = fill.alpha * there), r.topLeft, r.size, CornerRadius(PillRadius.toPx()))
        },
      verticalAlignment = Alignment.CenterVertically,
    ) {
      IconPill(
        Lucide.Search,
        stringResource(R.string.search),
        onClick = { onPage(Page.Search) },
        selected = shown == Page.Search,
        ink = ink(Page.Search),
        // Nothing focusable sits beyond the ends of the row; without this LEFT would drop into the page.
        modifier =
          placed(Page.Search)
            .focusRequester(pills.getValue(Page.Search))
            .onFocusChanged { if (it.isFocused) onPage(Page.Search) }
            .focusProperties { left = FocusRequester.Cancel },
      )
      Spacer(Modifier.width(8.dp))
      Page.entries
        .filter { it.kind != null }
        .forEach { p ->
          TabPill(
            stringResource(p.label),
            selected = shown == p,
            onClick = { onPage(p) },
            ink = ink(p),
            modifier = placed(p).focusRequester(pills.getValue(p)).onFocusChanged { if (it.isFocused) onPage(p) },
          )
          Spacer(Modifier.width(4.dp))
        }
    }
    Spacer(Modifier.weight(1f))
    IconPill(
      Lucide.Settings,
      stringResource(R.string.settings),
      onClick = { onPage(Page.Settings) },
      selected = shown == Page.Settings,
      // The glyph, not the pill's padding, sits on the margin, as the logo's ink does on the left.
      modifier =
        Modifier.offset(x = 8.dp)
          .focusRequester(pills.getValue(Page.Settings))
          .onFocusChanged { if (it.isFocused) onPage(Page.Settings) }
          .focusProperties { right = FocusRequester.Cancel },
    )
  }
}

// The nav's shape and everything that turns with it, on one spring so they arrive together;
// stiffer than the page's, so the selection lands well before the page settles.
private fun <T> glide() = spring<T>(dampingRatio = 1f, stiffness = 900f)

// MaterialTheme.shapes.small, which the pills are cut to.
private val PillRadius = 8.dp

// The web's search field as a remote wants it: a pill until pressed, then a
// field with the keyboard up; Search or BACK closes it with the text kept, and
// the rows under it follow as it is typed.
private val FieldHeight = 44.dp

@Composable
private fun SearchField(
  value: String,
  onChange: (String) -> Unit,
  placeholder: String,
  modifier: Modifier = Modifier,
) {
  var editing by remember { mutableStateOf(false) }
  val field = remember { FocusRequester() }
  val pill = remember { FocusRequester() }
  var opened by remember { mutableStateOf(false) }
  BackHandler(editing) { editing = false }
  LaunchedEffect(editing) {
    if (editing) {
      opened = true
      runCatching { field.requestFocus() }
    } else if (opened) runCatching { pill.requestFocus() }
  }
  Row(
    modifier
      .height(FieldHeight)
      .border(1.dp, if (editing) Palette.ring else Palette.border, MaterialTheme.shapes.small),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    if (editing) {
      Icon(
        Lucide.Search,
        contentDescription = null,
        tint = Palette.mutedForeground,
        modifier = Modifier.padding(start = 12.dp).size(18.dp),
      )
      Spacer(Modifier.width(8.dp))
      BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = Palette.foreground),
        cursorBrush = SolidColor(Palette.primary),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { editing = false }),
        modifier = Modifier.weight(1f).padding(end = 12.dp).focusRequester(field),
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
          Modifier.fillMaxWidth().height(FieldHeight).padding(horizontal = 12.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Icon(Lucide.Search, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.width(8.dp))
          Text(
            value.ifEmpty { placeholder },
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
  }
}

// The web's segmented tabs: muted text, the active one on the accent surface.
// Focus inverts (white on black becomes black on white) so it never reads as "selected".
@Composable
fun TabPill(
  label: String,
  selected: Boolean,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  icon: String? = null,
  ink: Color? = null,
) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ink?.let { inked(it) }
        ?: ClickableSurfaceDefaults.colors(
          containerColor = if (selected) Palette.accent else Color.Transparent,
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
// `selected` is the web's accent surface.
@Composable
fun IconPill(
  icon: ImageVector,
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  selected: Boolean = false,
  ink: Color? = null,
  shape: Shape = MaterialTheme.shapes.small,
) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(shape),
    colors =
      ink?.let { inked(it) }
        ?: ClickableSurfaceDefaults.colors(
          containerColor = if (selected) Palette.accent else Color.Transparent,
          focusedContainerColor = Palette.foreground,
          contentColor = if (selected) Palette.foreground else Palette.mutedForeground,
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

// A pill with `ink` draws no backdrop of its own in any state: something behind it does (Nav).
@Composable
private fun inked(ink: Color) =
  ClickableSurfaceDefaults.colors(
    containerColor = Color.Transparent,
    focusedContainerColor = Color.Transparent,
    pressedContainerColor = Color.Transparent,
    contentColor = ink,
    focusedContentColor = ink,
    pressedContentColor = ink,
  )
