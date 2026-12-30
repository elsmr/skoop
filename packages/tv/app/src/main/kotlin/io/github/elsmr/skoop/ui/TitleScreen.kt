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
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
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
import com.composables.icons.lucide.CalendarClock
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.CircleAlert
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.Clock
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.RefreshCw
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.Primary
import io.github.elsmr.skoop.net.Secondary
import io.github.elsmr.skoop.net.brings
import io.github.elsmr.skoop.net.byAiring
import io.github.elsmr.skoop.net.heroActions
import io.github.elsmr.skoop.net.left
import io.github.elsmr.skoop.net.partway
import io.github.elsmr.skoop.net.playNow
import io.github.elsmr.skoop.net.playNowSource
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.specialsLast
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.net.year
import io.github.elsmr.skoop.net.years
import io.github.elsmr.skoop.player.clock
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

// The padding Next up and the episode rows keep around their content, hung into the margin
// so their stills line up with the poster; the hero is set in by as much.
private val Inset = 12.dp
private val StillWidth = 224.dp
// The widest the hero's prose runs, so its lines stay a comfortable read from the couch.
private val Measure = 560.dp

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

// A primary button's face: what it says, its icon, the muted words after it, and what it does.
private class Lead(val label: String, val icon: ImageVector, val extra: String? = null, val onClick: () -> Unit)

private val Active = setOf("downloading", "imported")

// A season's name on its tab and in the player's panel.
@Composable
fun seasonName(n: Int): String = if (n == 0) stringResource(R.string.specials) else stringResource(R.string.season_n, n)

// "S01E04" → "S1 E4", as the web's episode labels read.
fun episodeLabel(key: String): String =
  Regex("S(\\d+)E(\\d+)").matchEntire(key)?.let { "S${it.groupValues[1].toInt()} E${it.groupValues[2].toInt()}" } ?: key

// TitlePage.tsx's hero, Next up and seasons for a remote. The library row is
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
  val nextCard = next?.takeIf { it.still != null || it.overview != null }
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
    (meta?.backdrop ?: card?.backdrop)?.let { Backdrop(daemon.url(it), list, Modifier.align(Alignment.TopEnd)) }
    // One scrolling column: the remote walking down from the hero brings Next up, the seasons
    // and the episodes up in turn.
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
          // TitlePage.tsx: a ghost "← Library" over the content, no bar — the page
          // already says the title once. -ml-2 there; the pill's own padding here.
          BackButton(stringResource(R.string.library), onBack, Modifier.offset(x = (-10).dp).focusRequester(back))
          Spacer(Modifier.height(16.dp))
          Row {
            Poster(
              imdbId,
              title,
              (meta?.poster ?: card?.poster)?.let(daemon::url),
              Modifier.width(184.dp).border(1.dp, Palette.border, MaterialTheme.shapes.medium),
            )
            Spacer(Modifier.width(32.dp))
            Column(Modifier.weight(1f).padding(top = 4.dp)) {
              Row(verticalAlignment = Alignment.Bottom) {
                Text(
                  title,
                  style = MaterialTheme.typography.displaySmall,
                  maxLines = 2,
                  overflow = TextOverflow.Ellipsis,
                  modifier = Modifier.weight(1f, fill = false),
                )
                if (year != null) {
                  Spacer(Modifier.width(12.dp))
                  Text(
                    years(
                      kind,
                      year,
                      meta?.status ?: card?.status,
                      episodes.mapNotNull { it.aired }.maxOrNull() ?: row?.episodes?.latestAired,
                    ),
                    style = MaterialTheme.typography.displaySmall.copy(fontWeight = FontWeight.Light),
                    color = Palette.mutedForeground,
                  )
                }
              }
              Spacer(Modifier.height(10.dp))
              Text(
                dots(
                  listOfNotNull(
                      if (kind == "movie") runtime(meta?.runtimeMin ?: card?.runtimeMin)
                      else
                        seasons
                          .count { it.season > 0 }
                          .takeIf { it > 0 }
                          ?.let { pluralStringResource(R.plurals.n_seasons, it, it) },
                      (meta?.genres ?: card?.genres)?.take(3)?.joinToString(", "),
                    )
                    .joinToString("  ·  "),
                ),
                style = MaterialTheme.typography.bodyMedium,
                color = Palette.mutedForeground,
              )
              RatingsRow(meta?.ratings ?: card?.ratings, prefs.ratings)
              if (meta?.tagline != null) {
                Spacer(Modifier.height(14.dp))
                Text(
                  meta.tagline,
                  style = MaterialTheme.typography.titleMedium.copy(fontStyle = FontStyle.Italic),
                  color = Palette.foreground.copy(alpha = 0.75f),
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                  modifier = Modifier.widthIn(max = Measure),
                )
              }
              if (meta?.overview != null) {
                Spacer(Modifier.height(if (meta.tagline != null) 6.dp else 16.dp))
                Text(
                  meta.overview,
                  style = MaterialTheme.typography.bodyMedium,
                  color = Palette.foreground.copy(alpha = 0.85f),
                  maxLines = 3,
                  overflow = TextOverflow.Ellipsis,
                  modifier = Modifier.widthIn(max = Measure),
                )
              }
              if (!meta?.cast.isNullOrEmpty()) {
                Spacer(Modifier.height(8.dp))
                Text(
                  dots(stringResource(R.string.cast) + "  ·  " + meta.cast.take(6).joinToString(", ")),
                  style = MaterialTheme.typography.bodySmall,
                  color = Palette.mutedForeground,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                  modifier = Modifier.widthIn(max = Measure),
                )
              }
              Spacer(Modifier.height(24.dp))
              // Without Next up between, DOWN from the buttons would take the full-width episode rows over the tabs.
              Row(
                Modifier.focusProperties {
                  if (kind == "series" && seasons.isNotEmpty() && nextCard == null) down = seasonTabs
                },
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
                        target?.let { t ->
                          if (t == "movie") partway?.let { stringResource(R.string.from_time, clock(it.position)) }
                          else episodeLabel(t)
                        },
                      ) {
                        target?.let { onPlay(it, null) }
                      }
                    Primary.Downloading ->
                      Lead(
                        stringResource(R.string.downloading),
                        Lucide.ArrowDownToLine,
                        jobs
                          .mapNotNull { it.torrent?.progress }
                          .takeIf { it.isNotEmpty() }
                          ?.let { "${(it.average() * 100).toInt()}%" },
                      ) {}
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
                    trailing =
                      lead.extra?.let { extra ->
                        {
                          Text(
                            dots(extra),
                            style = MaterialTheme.typography.labelMedium,
                            color = Palette.foreground.copy(alpha = 0.7f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                          )
                        }
                      },
                  )
                if (target != null && partway != null)
                  GhostButton(
                    stringResource(R.string.from_the_beginning),
                    onClick = { onPlay(target, 0.0) },
                    icon = Lucide.RefreshCw,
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
                      icon = if (secondary == Secondary.Following) Lucide.Check else Lucide.Plus,
                      modifier = Modifier.focusRequester(second),
                    )
                  Secondary.Add ->
                    SkoopButton(
                      stringResource(R.string.add_to_library),
                      onClick = { if (!busy) add(AddRequest(imdbId)) },
                      primary = false,
                      icon = Lucide.Plus,
                      modifier = Modifier.focusRequester(second),
                    )
                  null -> {}
                }
                if (target != null)
                  IconPill(Lucide.Ellipsis, stringResource(R.string.more), onClick = { titleMenu = true })
              }
              val left = partway?.left()
              if (partway?.duration != null && left != null)
                Row(Modifier.padding(top = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                  WatchLine((partway.position / partway.duration).toFloat(), Modifier.width(176.dp).clip(CircleShape))
                  Spacer(Modifier.width(12.dp))
                  Text(
                    stringResource(R.string.time_left, left),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Palette.mutedForeground,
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
        }
      }
      if (kind == "series" && seasons.isNotEmpty()) {
        if (nextCard != null)
          item(key = "next") {
            NextUp(nextCard, partway != null, daemon::url, Modifier.padding(top = 32.dp)) { onPlay(nextCard.key, null) }
          }
        item(key = "seasons") {
          // The pills' own padding hangs into the margin, as the back button's does.
          Seasons(
            seasons.map { it.season },
            season,
            seasonTabs,
            Modifier.padding(start = Inset - 10.dp, top = 28.dp, bottom = 10.dp),
          ) {
            picked = it
          }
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
private fun Still(
  src: String?,
  modifier: Modifier = Modifier,
  badge: String? = null,
  progress: Float? = null,
  watched: Boolean = false,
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
        Icon(Lucide.Check, contentDescription = null, tint = Palette.scrimForeground, modifier = Modifier.size(13.dp))
      }
    if (badge != null)
      Pill(Modifier.align(Alignment.BottomEnd).padding(6.dp)) {
        Text(badge, style = MaterialTheme.typography.labelSmall, color = Palette.scrimForeground, maxLines = 1)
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

// The backdrop behind the hero, set to the right and melting into the page on its left and
// bottom, so the hero's text stays on near-black. It slides away slower than the page and
// fades as the remote walks down, gone by the time the episodes are up.
@Composable
private fun Backdrop(src: String, list: LazyListState, modifier: Modifier = Modifier) {
  Box(
    modifier.fillMaxWidth(0.72f).aspectRatio(16f / 9f).graphicsLayer {
      val y = if (list.firstVisibleItemIndex == 0) list.firstVisibleItemScrollOffset.toFloat() else size.height
      translationY = -y * 0.4f
      alpha = (1f - y / size.height).coerceIn(0f, 1f)
    },
  ) {
    AsyncImage(
      model = src,
      contentDescription = null,
      contentScale = ContentScale.Crop,
      modifier = Modifier.fillMaxSize(),
    )
    Box(
      Modifier.fillMaxSize()
        .background(
          Brush.horizontalGradient(
            0f to Palette.background,
            0.45f to Palette.background.copy(alpha = 0.8f),
            1f to Palette.background.copy(alpha = 0.25f),
          ),
        )
        .background(Brush.verticalGradient(0.4f to Color.Transparent, 1f to Palette.background)),
    )
  }
}

// TitlePage.tsx NextUp: the episode to watch next with what it takes to choose it.
@Composable
private fun NextUp(
  e: EpisodeView,
  partway: Boolean,
  url: (String) -> String,
  modifier: Modifier = Modifier,
  onPlay: () -> Unit,
) {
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
    border =
      ClickableSurfaceDefaults.border(
        border = Border(BorderStroke(1.dp, Palette.border), shape = MaterialTheme.shapes.medium),
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.01f),
    modifier = modifier.fillMaxWidth(),
  ) {
    Row(Modifier.padding(Inset), verticalAlignment = Alignment.CenterVertically) {
      Still(e.still?.let(url), Modifier.width(StillWidth), badge = runtime(e.runtimeMin))
      Spacer(Modifier.width(20.dp))
      Column(Modifier.weight(1f)) {
        Text(
          stringResource(if (partway) R.string.continue_watching else R.string.up_next).uppercase(),
          style = MaterialTheme.typography.labelSmall,
          color = Palette.mutedForeground,
        )
        Spacer(Modifier.height(2.dp))
        Text(
          dots(listOfNotNull(episodeLabel(e.key), e.title).joinToString(" · ")),
          style = MaterialTheme.typography.titleLarge,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        if (e.overview != null) {
          Spacer(Modifier.height(8.dp))
          Text(
            e.overview,
            style = MaterialTheme.typography.bodyMedium,
            color = Palette.foreground.copy(alpha = 0.85f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
    }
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

// Seasons.tsx's episode line, drawn as Next up is: the still with its runtime and progress,
// the number and name, when it aired, and the overview, with its state at the end; on disk
// plays, the rest is dimmed and drawn without colour. Every row carries its overview, so the
// list keeps its height as focus moves down it. A long press is the row's ⋯ menu.
@Composable
private fun EpisodeRow(
  e: EpisodeView,
  still: String?,
  onDisk: Boolean,
  mark: WatchView?,
  watched: Boolean,
  nextUp: Boolean,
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
        contentColor = if (onDisk) Palette.foreground else Palette.mutedForeground.copy(alpha = 0.6f),
        focusedContentColor = Palette.foreground,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.01f),
    modifier = Modifier.fillMaxWidth(),
  ) {
    val date = e.aired?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    val aired = date != null && !date.isAfter(LocalDate.now())
    val left = mark?.left()
    Row(Modifier.fillMaxWidth().padding(Inset), verticalAlignment = Alignment.CenterVertically) {
      Still(
        still,
        Modifier.width(StillWidth),
        badge = runtime(e.runtimeMin),
        progress = mark?.duration?.let { (mark.position / it).toFloat() },
        watched = watched,
        muted = !onDisk,
      )
      Spacer(Modifier.width(20.dp))
      Column(Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(
            "${e.episode}. ${e.title ?: episodeLabel(e.key)}",
            style = MaterialTheme.typography.titleLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
          )
          if (nextUp) {
            Spacer(Modifier.width(10.dp))
            Pill {
              Text(
                stringResource(R.string.up_next).uppercase(),
                style = MaterialTheme.typography.labelSmall,
                color = Palette.foreground,
              )
            }
          }
        }
        if (aired) {
          Spacer(Modifier.height(4.dp))
          Text(humanDate(date), style = MaterialTheme.typography.bodySmall, color = Palette.mutedForeground)
        }
        if (e.overview != null) {
          Spacer(Modifier.height(8.dp))
          Text(
            e.overview,
            style = MaterialTheme.typography.bodyMedium,
            color = Palette.foreground.copy(alpha = 0.8f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
      when {
        watched -> State(Lucide.CircleCheck, Palette.success, stringResource(R.string.watched))
        left != null -> State(Lucide.Clock, Palette.mutedForeground, stringResource(R.string.time_left, left))
        e.active -> State(Lucide.ArrowDownToLine, Palette.info, stringResource(R.string.downloading))
        onDisk -> {}
        aired -> State(Lucide.CircleAlert, Palette.warning.copy(alpha = 0.7f), stringResource(R.string.missing))
        date == LocalDate.now().plusDays(1) ->
          State(Lucide.CalendarClock, Palette.mutedForeground, stringResource(R.string.airs_tomorrow))
        date != null ->
          State(Lucide.CalendarClock, Palette.mutedForeground, stringResource(R.string.airs, humanDate(date)))
        else -> State(Lucide.CalendarClock, Palette.mutedForeground, stringResource(R.string.tba))
      }
    }
  }
}

// An episode's state at the end of its row: the icon carries the colour, the word stays quiet.
@Composable
private fun State(icon: ImageVector, tint: Color, label: String) {
  Row(Modifier.padding(start = 24.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(16.dp))
    Spacer(Modifier.width(8.dp))
    Text(label, style = MaterialTheme.typography.labelMedium, color = Palette.mutedForeground, maxLines = 1)
  }
}
