package io.github.elsmr.skoop.ui

import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.relocation.BringIntoViewResponder
import androidx.compose.foundation.relocation.bringIntoViewResponder
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.composables.icons.lucide.ArrowDownToLine
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.Primary
import io.github.elsmr.skoop.net.Secondary
import io.github.elsmr.skoop.net.brings
import io.github.elsmr.skoop.net.byAiring
import io.github.elsmr.skoop.net.heroActions
import io.github.elsmr.skoop.net.language
import io.github.elsmr.skoop.net.left
import io.github.elsmr.skoop.net.partway
import io.github.elsmr.skoop.net.playNow
import io.github.elsmr.skoop.net.playNowSource
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.specialsLast
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.net.year
import io.github.elsmr.skoop.net.years
import io.github.elsmr.skoop.wire.AddRequest
import io.github.elsmr.skoop.wire.AddResult
import io.github.elsmr.skoop.wire.EpisodeView
import io.github.elsmr.skoop.wire.FollowRequest
import io.github.elsmr.skoop.wire.ItemDetail
import io.github.elsmr.skoop.wire.MediaFile
import io.github.elsmr.skoop.wire.Ratings
import io.github.elsmr.skoop.wire.WatchView
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The padding the episode rows keep around their content, hung into the margin so their
// numbers line up with the title; the rest of the page is set in by as much.
private val Inset = 12.dp
private val StillWidth = 168.dp
// The widest the title runs before it wraps, clear of the bright side of the art.
private val Measure = 560.dp
// How far down the art goes: the overview and the first of the seasons still fit under it.
private val HeroHeight = 360.dp

// A date as someone would say it: the days either side of today by name, the coming week by
// weekday, anything else day and month, with the year only when it is not this one.
@Composable
fun humanDate(date: LocalDate): String {
  val today = LocalDate.now()
  val locale = LocalConfiguration.current.locales[0]
  return when (ChronoUnit.DAYS.between(today, date)) {
    -1L -> stringResource(R.string.yesterday)
    0L -> stringResource(R.string.today)
    1L -> stringResource(R.string.tomorrow)
    in 2L..6L -> date.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, locale)
    else -> {
      val skeleton = if (date.year == today.year) "dMMM" else "dMMMy"
      date.format(DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton)))
    }
  }
}

// The system's toast stands in for the web's: the TV has nowhere else that says something and goes.
fun say(context: Context, text: String) = Toast.makeText(context, text, Toast.LENGTH_LONG).show()

// report.ts reportAdd: what was not added and why. A download that started needs no word; its card shows it.
fun reportAdd(context: Context, r: AddResult) {
  val lines =
    r.skipped.map {
      val what =
        if (it.want == "movie") context.getString(R.string.not_added)
        else context.getString(R.string.key_not_added, episodeLabel(it.want))
      "$what: ${it.reason}"
    } + r.notes
  if (lines.isNotEmpty()) say(context, lines.joinToString("\n"))
}

// Play now: ask for what plays first, then open the player on it while it downloads, or say
// which client has it.
suspend fun playNowFor(live: Live, detail: ItemDetail, context: Context, open: (key: String) -> Unit) {
  val (request, key) = playNow(detail, LocalDate.now(ZoneOffset.UTC).toString())
  when (val r = live.daemon.add(request)) {
    is Outcome.Err -> say(context, r.message)
    is Outcome.Ok -> {
      reportAdd(context, r.value)
      val from = playNowSource(r.value, live.snapshot.value, detail.item.imdbId, key)
      if (from?.streams == true) open(key)
      else if (from != null)
        say(context, context.getString(R.string.play_now_elsewhere, from.client.replaceFirstChar(Char::uppercase)))
    }
  }
}

// A primary button's face: what it says, its icon, the lighter words after it, how far along it is, and what it does.
private class Lead(
  val label: String,
  val icon: ImageVector,
  val extra: String? = null,
  val progress: Float? = null,
  val onClick: () -> Unit,
)

private val Active = setOf("downloading", "imported")

// A season's name on its tab and in the player's panel.
@Composable
fun seasonName(n: Int): String = if (n == 0) stringResource(R.string.specials) else stringResource(R.string.season_n, n)

// "S01E04" → "S1 E4", as the web's episode labels read.
fun episodeLabel(key: String): String =
  Regex("S(\\d+)E(\\d+)").matchEntire(key)?.let { "S${it.groupValues[1].toInt()} E${it.groupValues[2].toInt()}" } ?: key

// TitlePage.tsx's hero, story and seasons for a remote. The library row is
// what the card already knew, so the page paints before the detail arrives.
@OptIn(ExperimentalFoundationApi::class)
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
  val snap by live.snapshot.collectAsStateWithLifecycle()
  val canAdd by live.canAdd.collectAsStateWithLifecycle()
  val streams by live.streams.collectAsStateWithLifecycle()
  val context = LocalContext.current
  val row = rows?.firstOrNull { it.imdbId == imdbId }
  var detail by remember { mutableStateOf<ItemDetail?>(null) }
  var files by remember { mutableStateOf<List<MediaFile>>(emptyList()) }
  var error by remember { mutableStateOf<String?>(null) }
  var menu by remember { mutableStateOf<EpisodeView?>(null) }
  var titleMenu by remember { mutableStateOf(false) }
  var followMenu by remember { mutableStateOf(false) }
  // An add or Play now on its way; the buttons wait for it.
  var busy by remember { mutableStateOf(false) }
  val play = remember { FocusRequester() }
  val second = remember { FocusRequester() }
  val back = remember { FocusRequester() }
  val seasonTabs = remember { FocusRequester() }
  val scope = rememberCoroutineScope()

  // Detail and files land together, so the buttons are chosen once, from both.
  val reload: suspend () -> Unit = {
    val d = daemon.item(imdbId)
    val f = daemon.files(imdbId)
    when (d) {
      is Outcome.Ok -> detail = d.value
      is Outcome.Err -> error = d.message
    }
    if (f is Outcome.Ok) files = f.value
  }
  LaunchedEffect(imdbId, rows) { reload() }

  // The title's own item once its detail arrives (tagline, overview, cast); until
  // then what its card showed.
  val meta = detail?.item
  val card = row?.item
  val title = meta?.title ?: row?.title ?: ""
  val year = meta?.year ?: row?.year
  val kind = meta?.kind ?: row?.kind ?: "movie"
  val owned = files.map { it.key }.toSet()
  val episodes = detail?.seasons?.flatMap { it.episodes } ?: emptyList()
  val target =
    if (kind == "movie") (if ("movie" in owned) "movie" else null)
    else
      watch?.next?.get(imdbId)?.takeIf { it in owned }
        ?: files.map { it.key }.filter { it != "movie" }.minWithOrNull(byAiring)
  val next = target?.let { k -> episodes.firstOrNull { it.key == k } }
  val partway = target?.let { watch?.partway(imdbId, it) }
  // The season shown: the viewer's pick, else the one the Play button points at.
  var picked by rememberSaveable { mutableStateOf<Int?>(null) }
  val seasons = specialsLast(detail?.seasons ?: emptyList())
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

  // TitlePage.tsx: what the title's downloads and follow say, for the buttons.
  // UTC, as the daemon's planner and the web's today() count what has aired.
  val today = LocalDate.now(ZoneOffset.UTC).toString()
  val jobs = snap?.downloads?.filter { it.imdbId == imdbId && it.state in Active }.orEmpty()
  val active = jobs.isNotEmpty()
  val downloading = jobs.any { it.state == "downloading" }
  val follow =
    snap?.follows?.filter { it.imdbId == imdbId }?.let { f -> f.firstOrNull { it.state != "done" } ?: f.firstOrNull() }
  val notOut = kind == "movie" && follow?.releasableAt?.let { it > today } == true
  // live.ts liveSeasons: what is on its way comes from the snapshot, not the detail fetched before it.
  val missing = episodes.count { e ->
    !e.owned && jobs.none { brings(it.imdbId, it.episodeKey, imdbId, e.key) } && e.aired != null && e.aired <= today
  }
  // Nothing is offered to add until the detail says what the title is: the card's guess may be wrong.
  val (primary, secondary) =
    heroActions(
      kind,
      detail?.owned == true,
      target != null,
      active,
      missing,
      notOut,
      streams,
      follow?.state,
      canAdd && detail != null,
    )
  val catalogue = detail?.owned == false && !active && files.isEmpty()
  val perform = { block: suspend () -> Unit ->
    busy = true
    scope.launch {
      block()
      busy = false
    }
    Unit
  }
  val add = { r: AddRequest ->
    perform {
      when (val a = daemon.add(r)) {
        is Outcome.Ok -> reportAdd(context, a.value)
        is Outcome.Err -> say(context, a.message)
      }
    }
  }
  val told = { o: Outcome<*> -> if (o is Outcome.Err) say(context, o.message) }

  // A file still downloading is listed once its first seconds are here, and a download that
  // fails or is removed changes no library row: the files are asked for again now and then
  // while something downloads, and the page once more when it stops (TitlePage.tsx does the same).
  var wasDownloading by remember { mutableStateOf(false) }
  LaunchedEffect(downloading) {
    if (!downloading) {
      if (wasDownloading) reload()
      return@LaunchedEffect
    }
    wasDownloading = true
    while (true) {
      delay(5_000)
      (daemon.files(imdbId) as? Outcome.Ok)?.let { files = it.value }
    }
  }

  // The remote lands once the page knows its buttons: on the red one, else the one beside it, else Back.
  val ready = detail != null || target != null
  LaunchedEffect(ready) {
    if (ready) runCatching { (if (primary != null) play else if (secondary != null) second else back).requestFocus() }
  }

  // A TV's default bring-into-view pivots the focused button to a third of the way down,
  // scrolling a show's page off its top as it opens. Anything focused in the hero asks for
  // the whole hero instead, which only fits with the page at its top.
  var heroSize by remember { mutableStateOf(Size.Zero) }
  val wholeHero = remember {
    object : BringIntoViewResponder {
      override fun calculateRectForParent(localRect: Rect) = Rect(Offset.Zero, heroSize)

      override suspend fun bringChildIntoView(localRect: () -> Rect?) = Unit
    }
  }

  val list = rememberLazyListState()
  Box(Modifier.fillMaxSize()) {
    Backdrop(imdbId, (meta?.backdrop ?: card?.backdrop)?.let(daemon::url), list)
    // One scrolling column: the remote walking down from the hero brings the seasons and the
    // episodes up in turn.
    LazyColumn(
      state = list,
      contentPadding = PaddingValues(start = PageX - Inset, end = PageX - Inset, top = PageY, bottom = PageY),
      modifier = Modifier.fillMaxSize(),
    ) {
      item(key = "hero") {
        Column(
          Modifier.padding(horizontal = Inset)
            .onSizeChanged { heroSize = it.toSize() }
            .bringIntoViewResponder(wholeHero),
        ) {
          Box(Modifier.fillMaxWidth().heightIn(min = HeroHeight - PageY)) {
            // The pill's own padding hangs into the margin.
            BackButton(stringResource(R.string.library), onBack, Modifier.offset(x = (-10).dp).focusRequester(back))
            Column(Modifier.align(Alignment.BottomStart).padding(top = 48.dp, bottom = 20.dp)) {
              Text(
                title,
                style = MaterialTheme.typography.displayLarge,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = Measure),
              )
              Row(
                Modifier.padding(top = 6.dp, bottom = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                listOfNotNull(
                    year?.let {
                      years(
                        kind,
                        it,
                        meta?.status ?: card?.status,
                        episodes.mapNotNull { e -> e.aired }.maxOrNull() ?: row?.episodes?.latestAired,
                      )
                    },
                    if (kind == "movie") runtime(meta?.runtimeMin ?: card?.runtimeMin)
                    else
                      seasons
                        .count { it.season > 0 }
                        .takeIf { it > 0 }
                        ?.let { pluralStringResource(R.plurals.n_seasons, it, it) },
                    (meta?.genres ?: card?.genres)?.take(3)?.joinToString(", "),
                  )
                  .forEach {
                    Text(
                      it,
                      style = MaterialTheme.typography.bodyMedium,
                      color = Palette.foreground.copy(alpha = 0.8f),
                      maxLines = 1,
                    )
                  }
                RatingsRow(meta?.ratings ?: card?.ratings, prefs.ratings)
              }
              Row(
                // The episode rows are as wide as the page, so DOWN would take one of them over the tabs.
                Modifier.focusProperties { if (seasons.size > 1) down = seasonTabs },
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                // One button whatever it says, so focus stays on it as Add turns into Downloading and then Play.
                val lead =
                  when (primary) {
                    Primary.Play ->
                      Lead(
                        stringResource(if (partway != null) R.string.resume else R.string.play),
                        PlayFilled,
                        listOfNotNull(
                            target?.takeIf { it != "movie" }?.let(::episodeLabel),
                            partway?.left()?.let { stringResource(R.string.time_left, it) },
                          )
                          .joinToString("  ·  ")
                          .ifEmpty { null },
                        partway?.let { p -> p.duration?.let { (p.position / it).toFloat() } },
                      ) {
                        target?.let { onPlay(it, null) }
                      }
                    Primary.Downloading -> {
                      val done = jobs.mapNotNull { it.torrent?.progress }.takeIf { it.isNotEmpty() }?.average()
                      Lead(
                        stringResource(R.string.downloading),
                        Lucide.ArrowDownToLine,
                        done?.let { "${(it * 100).toInt()}%" },
                        done?.toFloat(),
                      ) {}
                    }
                    Primary.PlayNow ->
                      Lead(stringResource(R.string.play_now), PlayFilled) {
                        val d = detail
                        if (!busy && d != null) perform { playNowFor(live, d, context) { key -> onPlay(key, null) } }
                      }
                    Primary.Add ->
                      Lead(
                        stringResource(if (kind == "movie") R.string.add_to_library else R.string.download_missing),
                        Lucide.Plus,
                      ) {
                        if (!busy) add(AddRequest(imdbId))
                      }
                    null -> null
                  }
                if (lead != null)
                  SkoopButton(
                    label = lead.label,
                    icon = lead.icon,
                    onClick = lead.onClick,
                    modifier = Modifier.focusRequester(play),
                    primary = primary != Primary.Downloading,
                    shape = CircleShape,
                    progress = lead.progress,
                    trailing =
                      lead.extra?.let { extra ->
                        {
                          Text(
                            dots(extra),
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                          )
                        }
                      },
                  )
                if (target != null && partway != null)
                  SkoopButton(
                    stringResource(R.string.from_the_beginning),
                    onClick = { onPlay(target, 0.0) },
                    primary = false,
                    shape = CircleShape,
                  )
                when (secondary) {
                  Secondary.Follow,
                  Secondary.Following ->
                    SkoopButton(
                      stringResource(if (secondary == Secondary.Following) R.string.following else R.string.follow),
                      onClick = {
                        val f = follow
                        if (busy) Unit
                        else if (f != null && f.state == "paused") perform { told(daemon.setFollow(f.id, "active")) }
                        else followMenu = true
                      },
                      primary = false,
                      shape = CircleShape,
                      icon = if (secondary == Secondary.Following) Lucide.Check else Lucide.Plus,
                      modifier = Modifier.focusRequester(second),
                    )
                  Secondary.Add ->
                    SkoopButton(
                      stringResource(R.string.add_to_library),
                      onClick = { if (!busy) add(AddRequest(imdbId)) },
                      primary = false,
                      shape = CircleShape,
                      icon = Lucide.Plus,
                      modifier = Modifier.focusRequester(second),
                    )
                  null -> {}
                }
                if (target != null)
                  IconPill(
                    Lucide.Ellipsis,
                    stringResource(R.string.more),
                    onClick = { titleMenu = true },
                    selected = true,
                    shape = CircleShape,
                  )
              }
              val state =
                when {
                  notOut ->
                    follow?.releasableAt?.let {
                      stringResource(R.string.not_out_yet, humanDate(LocalDate.parse(it.take(10))))
                    }
                  catalogue ->
                    listOfNotNull(
                        stringResource(R.string.not_in_your_library_yet),
                        if (primary == Primary.PlayNow) stringResource(R.string.play_now_streams) else null,
                      )
                      .joinToString("  ·  ")
                  else -> null
                }
              if (state != null) {
                Spacer(Modifier.height(12.dp))
                Text(
                  dots(state),
                  style = MaterialTheme.typography.bodyMedium,
                  color = Palette.mutedForeground,
                )
              }
              if (error != null) {
                Spacer(Modifier.height(12.dp))
                Text(error!!, color = Palette.destructive, style = MaterialTheme.typography.bodyMedium)
              }
            }
          }
          Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(48.dp)) {
            if (meta?.overview != null)
              Text(
                meta.overview,
                style = MaterialTheme.typography.bodyLarge,
                color = Palette.foreground.copy(alpha = 0.9f),
                maxLines = 5,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1.3f),
              )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
              meta?.cast?.takeIf { it.isNotEmpty() }?.let { Fact(stringResource(R.string.starring), it.take(4)) }
              meta
                ?.directors
                ?.takeIf { it.isNotEmpty() }
                ?.let {
                  Fact(pluralStringResource(R.plurals.director, it.size), it)
                }
              meta?.language?.let { Fact(stringResource(R.string.language), listOf(language(it))) }
            }
          }
        }
      }
      if (kind == "series" && seasons.isNotEmpty()) {
        item(key = "seasons") {
          if (seasons.size > 1)
            // The pills' own padding hangs into the margin, as the back button's does.
            Seasons(
              seasons.map { it.season },
              season,
              seasonTabs,
              Modifier.padding(start = Inset - 10.dp, top = 28.dp, bottom = 6.dp),
            ) {
              picked = it
            }
          else
            Text(
              stringResource(R.string.episodes),
              style = MaterialTheme.typography.headlineSmall,
              modifier = Modifier.padding(start = Inset, top = 28.dp, bottom = 6.dp),
            )
        }
        val eps = seasons.firstOrNull { it.season == season }?.episodes ?: emptyList()
        items(eps.size, key = { eps[it].key }) { i ->
          val e = eps[i]
          EpisodeRow(
            e,
            still = e.still?.let(daemon::url),
            onDisk = e.key in owned,
            mark = watch?.partway(imdbId, e.key),
            watched = e.key in watchedKeys,
            nextUp = e.key == target,
            catalogue = catalogue,
            onPlay = { onPlay(e.key, null) },
            onMenu = { menu = e },
          )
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
            // actions.ts lead "missing": a show with something to play keeps fetching the rest in here.
            if (kind == "series" && canAdd && missing > 0)
              "${stringResource(R.string.download_missing)} ($missing)" to
                {
                  titleMenu = false
                  if (!busy) add(AddRequest(imdbId))
                }
            else null,
          ),
      )
    if (followMenu)
      ActionSheet(
        title = stringResource(R.string.follow),
        subtitle = title,
        onDismiss = { followMenu = false },
        actions =
          follow
            ?.takeIf { it.state == "active" }
            ?.let { f ->
              listOf(
                stringResource(R.string.stop_auto_download) to
                  {
                    followMenu = false
                    perform { told(daemon.unfollow(f.id)) }
                  },
              )
            }
            ?: listOf("new" to R.string.auto_new, "all" to R.string.auto_all).map { (want, label) ->
              stringResource(label) to
                {
                  followMenu = false
                  perform { told(daemon.follow(FollowRequest(imdbId, want))) }
                }
            },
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

// One of the story's facts, its label in a column of its own.
@Composable
private fun Fact(label: String, values: List<String>) {
  Row {
    Text(
      label,
      style = MaterialTheme.typography.bodyMedium,
      color = Palette.faint,
      modifier = Modifier.width(88.dp),
    )
    Text(
      values.joinToString(", "),
      style = MaterialTheme.typography.bodyMedium,
      color = Palette.foreground.copy(alpha = 0.75f),
      maxLines = 2,
      overflow = TextOverflow.Ellipsis,
    )
  }
}

@Composable
private fun Still(
  src: String?,
  modifier: Modifier = Modifier,
  progress: Float? = null,
  watched: Boolean = false,
  nextUp: Boolean = false,
  muted: Boolean = false,
) {
  Box(modifier.aspectRatio(16f / 9f).clip(MaterialTheme.shapes.small).background(Palette.muted)) {
    if (src != null)
      AsyncImage(
        model = src,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        colorFilter = if (muted) Grey else null,
        modifier = Modifier.fillMaxSize().alpha(if (muted) 0.45f else 1f),
      )
    if (watched)
      Box(
        Modifier.align(Alignment.TopEnd)
          .padding(6.dp)
          .size(20.dp)
          .background(Palette.scrim.copy(alpha = 0.6f), CircleShape),
        contentAlignment = Alignment.Center,
      ) {
        Icon(
          Lucide.Check,
          contentDescription = stringResource(R.string.watched),
          tint = Palette.scrimForeground,
          modifier = Modifier.size(13.dp),
        )
      }
    if (nextUp)
      Box(
        Modifier.align(Alignment.Center)
          .size(40.dp)
          .background(Palette.scrim.copy(alpha = 0.55f), CircleShape)
          .border(2.dp, Palette.scrimForeground, CircleShape),
        contentAlignment = Alignment.Center,
      ) {
        Icon(
          PlayFilled,
          contentDescription = stringResource(R.string.up_next),
          tint = Palette.scrimForeground,
          modifier = Modifier.size(16.dp),
        )
      }
    if (progress != null) WatchLine(progress, Modifier.align(Alignment.BottomStart).fillMaxWidth())
  }
}

// How far into a file the person is.
@Composable
private fun WatchLine(progress: Float, modifier: Modifier = Modifier) {
  Box(modifier.height(3.dp).background(Palette.scrimForeground.copy(alpha = 0.3f))) {
    Box(Modifier.fillMaxWidth(progress.coerceIn(0f, 1f)).height(3.dp).background(Palette.primary))
  }
}

// The art across the top of the page, melting into it below and on the left, so the title stays
// on near-black; without any, the gradient a card without a poster has. It slides away slower
// than the page and fades as the remote walks down, gone by the time the episodes are up.
@Composable
private fun Backdrop(imdbId: String, src: String?, list: LazyListState) {
  val (h1, h2) = remember(imdbId) { hues(imdbId) }
  Box(
    Modifier.fillMaxWidth()
      .height(HeroHeight)
      .graphicsLayer {
        val y = if (list.firstVisibleItemIndex == 0) list.firstVisibleItemScrollOffset.toFloat() else size.height
        translationY = -y * 0.4f
        alpha = (1f - y / size.height).coerceIn(0f, 1f)
      }
      .background(
        Brush.linearGradient(listOf(oklch(0.35f, 0.06f, h1.toFloat()), oklch(0.18f, 0.04f, h2.toFloat()))),
      ),
  ) {
    AsyncImage(
      model = src,
      contentDescription = null,
      contentScale = ContentScale.Crop,
      modifier = Modifier.fillMaxSize(),
    )
    // index.css .title-hero-scrim, its top lighter: there is no nav over it here.
    Box(
      Modifier.fillMaxSize()
        .background(
          Brush.verticalGradient(
            0f to Palette.background.copy(alpha = 0.6f),
            0.25f to Color.Transparent,
            0.38f to Color.Transparent,
            0.72f to Palette.background.copy(alpha = 0.7f),
            1f to Palette.background,
          ),
        )
        .background(
          Brush.horizontalGradient(0f to Palette.background.copy(alpha = 0.78f), 0.58f to Color.Transparent),
        ),
    )
  }
}

// The season tabs, one focus group: entering it from above or below lands on the season shown,
// and a pill shows its season as it takes focus, as the nav's pills do.
@Composable
private fun Seasons(
  seasons: List<Int>,
  shown: Int,
  entry: FocusRequester,
  modifier: Modifier = Modifier,
  onPick: (Int) -> Unit,
) {
  val pills = remember(seasons) { seasons.associateWith { FocusRequester() } }
  Row(
    modifier
      .fillMaxWidth()
      .focusRequester(entry)
      .focusProperties { onEnter = { pills[shown]?.requestFocus() } }
      .focusGroup()
      .horizontalScroll(rememberScrollState()),
    horizontalArrangement = Arrangement.spacedBy(6.dp),
  ) {
    seasons.forEach { n ->
      TabPill(
        seasonName(n),
        selected = n == shown,
        onClick = { onPick(n) },
        modifier = Modifier.focusRequester(pills.getValue(n)).onFocusChanged { if (it.isFocused) onPick(n) },
      )
    }
  }
}

// Seasons.tsx's episode line: the number, the still with its progress, the name and runtime,
// where it stands when it is not simply there to watch, and the overview; on disk plays, the
// rest is dimmed and drawn without colour. The next one to watch carries the play glyph.
// Every row carries its overview, so the list keeps its height as focus moves down it.
// A long press is the row's ⋯ menu.
@Composable
private fun EpisodeRow(
  e: EpisodeView,
  still: String?,
  onDisk: Boolean,
  mark: WatchView?,
  watched: Boolean,
  nextUp: Boolean,
  // Nothing of the title is in the library: its episodes are not missing, just not here.
  catalogue: Boolean,
  onPlay: () -> Unit,
  onMenu: () -> Unit,
) {
  Surface(
    onClick = onPlay,
    onLongClick = onMenu,
    enabled = onDisk,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Color.Transparent,
        focusedContainerColor = Palette.accent,
        disabledContainerColor = Color.Transparent,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.foreground,
        disabledContentColor = Palette.foreground,
      ),
    // A disabled surface still takes focus, but only its border can show it.
    border =
      ClickableSurfaceDefaults.border(
        focusedDisabledBorder =
          Border(BorderStroke(2.dp, Palette.mutedForeground), shape = MaterialTheme.shapes.medium),
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.01f),
    modifier = Modifier.fillMaxWidth(),
  ) {
    val date = e.aired?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    val left = mark?.left()
    // A disabled surface draws its content at part strength already.
    val quiet = if (onDisk) Palette.mutedForeground else Palette.foreground
    val state =
      when {
        left != null -> stringResource(R.string.time_left, left)
        e.active && !e.owned -> stringResource(R.string.downloading)
        onDisk -> null
        date == null -> stringResource(R.string.tba)
        !date.isAfter(LocalDate.now()) ->
          stringResource(if (catalogue) R.string.not_in_your_library_yet else R.string.missing)
        date == LocalDate.now().plusDays(1) -> stringResource(R.string.airs_tomorrow)
        else -> stringResource(R.string.airs, humanDate(date))
      }
    Row(Modifier.fillMaxWidth().padding(Inset), verticalAlignment = Alignment.CenterVertically) {
      Text(
        "${e.episode}",
        style = MaterialTheme.typography.bodyLarge,
        color = quiet,
        modifier = Modifier.width(32.dp),
      )
      Still(
        still,
        Modifier.width(StillWidth),
        progress = if (watched) 1f else mark?.duration?.let { (mark.position / it).toFloat() },
        watched = watched,
        nextUp = nextUp,
        muted = !onDisk,
      )
      Spacer(Modifier.width(20.dp))
      Column(Modifier.weight(1f)) {
        Row {
          Text(
            e.title ?: episodeLabel(e.key),
            style = MaterialTheme.typography.titleMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
          )
          runtime(e.runtimeMin)?.let {
            Text(
              it,
              style = MaterialTheme.typography.bodyMedium,
              color = quiet,
              modifier = Modifier.padding(start = 16.dp),
            )
          }
        }
        if (state != null) Text(state, style = MaterialTheme.typography.bodyMedium, color = quiet)
        if (e.overview != null)
          Text(
            e.overview,
            style = MaterialTheme.typography.bodyMedium,
            color = quiet,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 4.dp),
          )
      }
    }
  }
}
