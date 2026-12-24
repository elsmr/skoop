package io.github.elsmr.skoop.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.ChevronLeft
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Minus
import com.composables.icons.lucide.Plus
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.language
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.player.PGS
import io.github.elsmr.skoop.player.SUBTITLE_BACKDROPS
import io.github.elsmr.skoop.player.SUBTITLE_COLORS
import io.github.elsmr.skoop.player.SUBTITLE_EDGES
import io.github.elsmr.skoop.player.SUBTITLE_HEIGHTS
import io.github.elsmr.skoop.player.SUBTITLE_LOOKS
import io.github.elsmr.skoop.player.SUBTITLE_OPACITIES
import io.github.elsmr.skoop.player.SUBTITLE_SIZES
import io.github.elsmr.skoop.player.StyledLine
import io.github.elsmr.skoop.player.SubtitleStyle
import io.github.elsmr.skoop.player.defaultSubtitles
import io.github.elsmr.skoop.player.inLook
import io.github.elsmr.skoop.player.kind
import io.github.elsmr.skoop.player.step
import io.github.elsmr.skoop.wire.EpisodeView
import io.github.elsmr.skoop.wire.Season
import io.github.elsmr.skoop.wire.Stream
import io.github.elsmr.skoop.wire.SubtitleTrack
import io.github.elsmr.skoop.wire.WatchView
import java.time.LocalDate
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

val PanelWidth = 360.dp
internal val Arrows = setOf(FocusDirection.Left, FocusDirection.Right, FocusDirection.Up, FocusDirection.Down)

// ---- the panel and its rows --------------------------------------------------

// One card above the controls. Focus stays inside, as in a popover: past the last row the arrows
// do nothing, and Back leaves.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Panel(label: String, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
  val shape = RoundedCornerShape(Tokens.Radius.sheet)
  // A TV scrolls what has focus to a third of the way down; a list this short only needs it in view.
  CompositionLocalProvider(LocalBringIntoViewSpec provides Nearest) {
    Column(
      modifier
        .width(PanelWidth)
        .heightIn(max = 430.dp)
        .focusProperties { onExit = { if (requestedFocusDirection in Arrows) cancelFocusChange() } }
        .focusGroup()
        .semantics { paneTitle = label }
        .clip(shape)
        .background(Palette.card.copy(alpha = 0.96f))
        .border(1.dp, Wash, shape)
        .verticalScroll(rememberScrollState())
        .padding(6.dp),
      content = content,
    )
  }
}

@OptIn(ExperimentalFoundationApi::class) private val Nearest = object : BringIntoViewSpec {}

// Every row is one focus stop. A row that is a setting changes in place: `onStep` takes ←/→ and
// says whether that changed anything; at an end a fresh press is let through, for the settings
// screen, where it leads back to the sections.
@Composable
private fun PanelRow(
  modifier: Modifier = Modifier,
  onClick: (() -> Unit)? = null,
  onStep: ((Int) -> Boolean)? = null,
  current: Boolean = false,
  content: @Composable RowScope.() -> Unit,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  val shape = MaterialTheme.shapes.small
  Row(
    modifier
      .fillMaxWidth()
      .heightIn(min = 40.dp)
      .onKeyEvent { e ->
        val dir = if (e.key == Key.DirectionLeft) -1 else if (e.key == Key.DirectionRight) 1 else 0
        if (onStep == null || dir == 0 || e.type != KeyEventType.KeyDown) false
        else onStep(dir) || e.nativeKeyEvent.repeatCount > 0
      }
      .then(
        if (onClick != null) Modifier.clickable(interaction, indication = null, role = Role.Button, onClick = onClick)
        else Modifier.focusable(interactionSource = interaction),
      )
      .clip(shape)
      .background(
        if (focused) Wash else if (current) Palette.scrimForeground.copy(alpha = 0.08f) else Color.Transparent,
      )
      .border(2.dp, if (focused) FocusLine else Color.Transparent, shape)
      .padding(horizontal = 10.dp, vertical = 4.dp),
    verticalAlignment = Alignment.CenterVertically,
    content = content,
  )
}

// What a screen reader has in place of ←/→ on a setting's row, its name and its value.
@Composable
private fun Modifier.setting(label: String, value: String, onStep: (Int) -> Boolean): Modifier {
  val less = stringResource(R.string.less)
  val more = stringResource(R.string.more_of_it)
  return semantics(mergeDescendants = true) {
    contentDescription = label
    stateDescription = value
    customActions =
      listOf(CustomAccessibilityAction(less) { onStep(-1) }, CustomAccessibilityAction(more) { onStep(1) })
  }
}

// A setting with too many values to lay out: −  150%  +.
@Composable
private fun StepRow(
  label: String,
  value: String,
  less: Boolean,
  more: Boolean,
  onStep: (Int) -> Boolean,
  modifier: Modifier = Modifier,
  ends: Pair<@Composable () -> Unit, @Composable () -> Unit> =
    @Composable { StepIcon(Lucide.Minus) } to @Composable { StepIcon(Lucide.Plus) },
) {
  PanelRow(modifier.setting(label, value, onStep), onStep = onStep) {
    RowLabel(label)
    Row(
      Modifier.weight(1f)
        .height(30.dp)
        .background(Palette.scrimForeground.copy(alpha = 0.07f), MaterialTheme.shapes.extraSmall)
        .clearAndSetSemantics {},
      verticalAlignment = Alignment.CenterVertically,
    ) {
      StepEnd(less, ends.first)
      Text(
        value,
        style = MaterialTheme.typography.labelLarge,
        color = Palette.scrimForeground,
        textAlign = TextAlign.Center,
        maxLines = 1,
        modifier = Modifier.weight(1f),
      )
      StepEnd(more, ends.second)
    }
  }
}

@Composable
private fun StepEnd(on: Boolean, content: @Composable () -> Unit) =
  Box(
    Modifier.widthIn(min = 44.dp).fillMaxHeight().padding(horizontal = 10.dp).alpha(if (on) 1f else 0.3f),
    contentAlignment = Alignment.Center,
  ) {
    content()
  }

@Composable
private fun StepIcon(icon: ImageVector) =
  Icon(icon, contentDescription = null, tint = Quiet, modifier = Modifier.size(14.dp))

@Composable
private fun StepWord(text: String, size: Int = 13) =
  Text(text, style = MaterialTheme.typography.labelLarge.copy(fontSize = size.sp), color = Quiet, maxLines = 1)

@Composable
private fun RowLabel(text: String) =
  Text(
    text,
    style = MaterialTheme.typography.labelLarge,
    color = Quiet,
    maxLines = 1,
    modifier = Modifier.width(94.dp).clearAndSetSemantics {},
  )

// A setting whose few values are all on show, the chosen one lit. `bare` leaves its name to the
// screen reader.
@Composable
private fun <V> ChoiceRow(
  label: String,
  options: List<Pair<V, String>>,
  value: V?,
  onChange: (V) -> Unit,
  bare: Boolean = false,
  modifier: Modifier = Modifier,
  node: @Composable (V, String, Color) -> Unit = { _, name, color ->
    Text(name, style = MaterialTheme.typography.labelLarge, color = color, maxLines = 1)
  },
) {
  val at = options.indexOfFirst { it.first == value }
  val step = { d: Int ->
    // With none of them chosen there is nothing further back.
    val to = if (at < 0 && d < 0) at else (at + d).coerceIn(options.indices)
    if (to != at) onChange(options[to].first)
    to != at
  }
  PanelRow(modifier.setting(label, options.getOrNull(at)?.second.orEmpty(), step), onStep = step) {
    if (!bare) RowLabel(label)
    Row(Modifier.weight(1f).clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
      options.forEachIndexed { i, (v, name) ->
        Box(
          Modifier.weight(1f)
            .clip(MaterialTheme.shapes.extraSmall)
            .background(if (i == at) Palette.scrimForeground.copy(alpha = 0.16f) else Color.Transparent)
            .padding(horizontal = 4.dp, vertical = 5.dp),
          contentAlignment = Alignment.Center,
        ) {
          node(v, name, if (i == at) Palette.scrimForeground else Quiet)
        }
      }
    }
  }
}

// One of a list, the chosen one checked.
@Composable
private fun PickRow(
  name: String,
  detail: String?,
  on: Boolean,
  modifier: Modifier = Modifier,
  onPick: () -> Unit,
) {
  PanelRow(modifier.semantics { selected = on }, onClick = onPick) {
    Box(Modifier.size(16.dp), contentAlignment = Alignment.Center) {
      if (on) Icon(Lucide.Check, contentDescription = null, modifier = Modifier.size(16.dp))
    }
    Spacer(Modifier.width(8.dp))
    Text(
      dots(name),
      style = MaterialTheme.typography.labelLarge,
      modifier = Modifier.weight(1f),
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
    if (detail != null)
      Text(
        dots(detail),
        style = MaterialTheme.typography.labelMedium,
        color = Quiet,
        maxLines = 1,
        modifier = Modifier.padding(start = 16.dp),
      )
  }
}

@Composable
private fun ActionRow(name: String, modifier: Modifier = Modifier, onClick: () -> Unit) =
  PanelRow(modifier, onClick = onClick) {
    Text(name, style = MaterialTheme.typography.labelLarge, color = Quiet, maxLines = 1)
  }

// ---- audio -------------------------------------------------------------------

@Composable
fun AudioPanel(tracks: List<Stream>, current: Int?, onPick: (Stream) -> Unit, modifier: Modifier = Modifier) {
  val first = remember { FocusRequester() }
  LaunchedEffect(Unit) { first.requestFocus() }
  Panel(stringResource(R.string.audio), modifier) {
    val on = tracks.indexOfFirst { it.index == current }.coerceAtLeast(0)
    tracks.forEachIndexed { i, a ->
      PickRow(
        audioName(a),
        listOfNotNull(CODEC[a.codec] ?: a.codec.uppercase(), channels(a.channels)).joinToString(" "),
        on = a.index == current,
        modifier = if (i == on) Modifier.focusRequester(first) else Modifier,
      ) {
        onPick(a)
      }
    }
  }
}

// labels.ts / subtitles.ts: what a track is called — a name and a muted detail.
private val CODEC =
  mapOf(
    "eac3" to "E-AC-3",
    "ac3" to "AC-3",
    "truehd" to "TrueHD",
    "opus" to "Opus",
    "hevc" to "HEVC",
    "h264" to "H.264",
    "vp9" to "VP9",
  )

private fun channels(n: Int?) =
  when (n) {
    6 -> "5.1"
    8 -> "7.1"
    2 -> "stereo"
    1 -> "mono"
    null,
    0 -> null
    else -> "${n}ch"
  }

@Composable
private fun audioName(a: Stream): String =
  listOfNotNull(
      a.lang?.let(::language) ?: a.title ?: stringResource(R.string.audio),
      if (a.kind.commentary && a.lang != null) stringResource(R.string.commentary) else null,
    )
    .joinToString(" · ")

// ---- subtitles ---------------------------------------------------------------

enum class SubtitleTab {
  Tracks,
  Style,
}

// How the shown track is timed: by the daemon (`auto`, and the `rate` it runs at), and by hand on
// top of that.
data class SubtitleTiming(val auto: Double, val rate: Double, val manual: Double)

private const val NUDGE = 0.1

@Composable
fun SubtitlePanel(
  tab: SubtitleTab,
  onTab: (SubtitleTab) -> Unit,
  offered: List<SubtitleTrack>,
  // Every track of the file; more than are offered puts "All languages" below them.
  total: Int,
  current: String?,
  onPick: (String?) -> Unit,
  onShowAll: () -> Unit,
  timing: SubtitleTiming,
  onNudge: (manual: Double) -> Unit,
  style: SubtitleStyle,
  hdr: Boolean,
  onStyle: (SubtitleStyle) -> Unit,
  modifier: Modifier = Modifier,
) {
  val first = remember { FocusRequester() }
  val nudge = remember { FocusRequester() }
  // "All languages" goes as it is chosen, and the focus on it with it.
  LaunchedEffect(offered.size) {
    if (tab == SubtitleTab.Tracks) runCatching { first.requestFocus() }
  }
  Panel(stringResource(R.string.subtitles), modifier) {
    val styleName = stringResource(R.string.style)
    ChoiceRow(
      stringResource(R.string.section),
      listOf(
        SubtitleTab.Tracks to stringResource(R.string.subtitles),
        SubtitleTab.Style to if (hdr) "$styleName · HDR" else styleName,
      ),
      tab,
      onTab,
      bare = true,
    )
    if (tab == SubtitleTab.Style) {
      StyleRows(style, hdr, onStyle)
      return@Panel
    }
    PickRow(
      stringResource(R.string.off),
      null,
      on = current == null,
      modifier = if (offered.none { it.id == current }) Modifier.focusRequester(first) else Modifier,
    ) {
      onPick(null)
    }
    offered.forEach { t ->
      val (name, detail) = trackLabel(t, offered)
      PickRow(
        name,
        detail,
        on = t.id == current,
        modifier = if (t.id == current) Modifier.focusRequester(first) else Modifier,
      ) {
        onPick(t.id)
      }
    }
    if (offered.size < total) ActionRow(stringResource(R.string.all_languages, total), onClick = onShowAll)
    if (current != null) {
      Spacer(Modifier.padding(horizontal = 4.dp, vertical = 6.dp).fillMaxWidth().height(1.dp).background(Wash))
      val (auto, rate, manual) = timing
      val offset = Math.round((auto + manual) * 1000) / 1000.0
      val timed = auto != 0.0 || rate != 1.0
      val shown = if (offset == 0.0) stringResource(R.string.in_sync) else signed(offset)
      StepRow(
        stringResource(R.string.timing),
        // Until the viewer nudges it, the track runs as the daemon timed it.
        if (timed && manual == 0.0) "$shown · ${stringResource(R.string.auto)}" else shown,
        less = true,
        more = true,
        onStep = {
          onNudge(manual + it * NUDGE)
          true
        },
        modifier = Modifier.focusRequester(nudge),
        ends =
          @Composable { StepWord(stringResource(R.string.earlier)) } to
            @Composable { StepWord(stringResource(R.string.later)) },
      )
      val how =
        listOfNotNull(
          if (rate != 1.0) rateLabel(rate) else null,
          if (auto != 0.0 && manual != 0.0) stringResource(R.string.timing_auto_you, signed(auto), signed(manual))
          else null,
        )
      if (how.isNotEmpty())
        Text(
          dots(how.joinToString(" · ")),
          style = MaterialTheme.typography.labelMedium,
          color = Quiet,
          modifier = Modifier.padding(start = 104.dp, top = 2.dp, bottom = 4.dp),
        )
      if (manual != 0.0)
        ActionRow(stringResource(if (timed) R.string.reset_to_auto else R.string.reset_timing)) {
          nudge.requestFocus()
          onNudge(0.0)
        }
    }
  }
}

// .sub-preview: a night-blue field with a cool glow top-left and a warm one bottom-right.
// Literal colours, as in index.css: a stand-in film frame, not the UI.
fun Modifier.subtitleFrame() = drawBehind {
  drawRect(Color(0xFF0B0F1A))
  val glow = { c: Color, at: Offset, r: Float ->
    drawRect(Brush.radialGradient(listOf(c, Color.Transparent), center = at, radius = r))
  }
  glow(Color(0xFF3A5A8A).copy(alpha = 0.7f), Offset(size.width * 0.2f, size.height * 0.05f), size.width * 0.45f)
  glow(Color(0xFF6A4A3A).copy(alpha = 0.55f), Offset(size.width * 0.9f, size.height * 1f), size.width * 0.4f)
}

// How subtitles look, for the player's panel and the settings screen: each value is a row of its own.
@Composable
fun StyleRows(style: SubtitleStyle, hdr: Boolean, onChange: (SubtitleStyle) -> Unit) {
  ChoiceRow(
    stringResource(R.string.look),
    SUBTITLE_LOOKS.mapIndexed { i, (name, _) -> i to stringResource(name) },
    // Known by what a look sets, whatever the size, the height and the brightness.
    SUBTITLE_LOOKS.indices.firstOrNull { inLook(style, it, hdr) == style },
    { onChange(inLook(style, it, hdr)) },
    bare = true,
  ) { i, name, color ->
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
      Box(
        Modifier.fillMaxWidth().height(34.dp).clip(RoundedCornerShape(4.dp)).subtitleFrame(),
        contentAlignment = Alignment.Center,
      ) {
        StyledLine(
          AnnotatedString("Aa"),
          inLook(style, i, hdr),
          with(LocalDensity.current) { 17.sp.toPx() },
        )
      }
      Text(name, style = MaterialTheme.typography.labelMedium, color = color, maxLines = 1)
    }
  }
  val along = { values: List<Float>, value: Float, set: (Float) -> SubtitleStyle ->
    { d: Int ->
      val to = step(values, value, d)
      if (to != value) onChange(set(to))
      to != value
    }
  }
  StepRow(
    stringResource(R.string.size),
    percent(style.size),
    less = style.size > SUBTITLE_SIZES.first(),
    more = style.size < SUBTITLE_SIZES.last(),
    onStep = along(SUBTITLE_SIZES, style.size) { style.copy(size = it) },
    ends = @Composable { StepWord("A", 11) } to @Composable { StepWord("A", 18) },
  )
  StepRow(
    stringResource(R.string.height),
    if (style.height == 0) stringResource(R.string.lowest) else "+${style.height}",
    less = style.height > 0,
    more = style.height < SUBTITLE_HEIGHTS,
    onStep = {
      val to = (style.height + it).coerceIn(0, SUBTITLE_HEIGHTS)
      if (to != style.height) onChange(style.copy(height = to))
      to != style.height
    },
  )
  StepRow(
    stringResource(R.string.brightness),
    percent(style.opacity),
    less = style.opacity > SUBTITLE_OPACITIES.first(),
    more = style.opacity < SUBTITLE_OPACITIES.last(),
    onStep = along(SUBTITLE_OPACITIES, style.opacity) { style.copy(opacity = it) },
  )
  ChoiceRow(
    stringResource(R.string.colour),
    SUBTITLE_COLORS.map { (c, name) -> c to stringResource(name) },
    style.color,
    { onChange(style.copy(color = it)) },
  ) { c, _, _ ->
    Box(Modifier.size(18.dp).background(c, CircleShape))
  }
  ChoiceRow(
    stringResource(R.string.edge),
    SUBTITLE_EDGES.map { (e, name) -> e to stringResource(name) },
    style.edge,
    { onChange(style.copy(edge = it)) },
  )
  ChoiceRow(
    stringResource(R.string.background),
    SUBTITLE_BACKDROPS.map { (b, name) -> b to stringResource(name) },
    style.background,
    { onChange(style.copy(background = it)) },
  )
  ActionRow(stringResource(R.string.reset_style)) { onChange(defaultSubtitles(hdr)) }
}

private val FORMAT =
  mapOf(
    "subrip" to "SRT",
    "srt" to "SRT",
    "ass" to "ASS",
    "ssa" to "SSA",
    "mov_text" to "MP4",
    "webvtt" to "VTT",
    "vtt" to "VTT",
    "text" to "TXT",
    PGS to "PGS",
  )

// The language (with SDH / forced) names a track; release-group titles repeat that or
// say nothing, so they show only without a language. The format only when two rows
// would otherwise read the same.
@Composable
private fun trackLabel(t: SubtitleTrack, among: List<SubtitleTrack>): Pair<String, String?> {
  val fallback = stringResource(R.string.subtitles)
  val forced = stringResource(R.string.forced)
  val commentary = stringResource(R.string.commentary)
  val name = { x: SubtitleTrack ->
    listOfNotNull(
        x.lang?.let(::language) ?: x.title ?: fallback,
        if (x.sdh) "SDH" else null,
        if (x.forced) forced else null,
        if (x.kind.commentary && x.lang != null) commentary else null,
      )
      .distinct()
      .joinToString(" · ")
  }
  val n = name(t)
  val twins = among.count { name(it) == n } > 1
  return n to if (twins) (FORMAT[t.codec] ?: t.codec.uppercase()) + (t.title?.let { " · $it" } ?: "") else null
}

private fun signed(s: Double) = (if (s > 0) "+" else if (s < 0) "\u2212" else "") + "%.1f s".format(Locale.ROOT, abs(s))

private fun percent(v: Float) = "${(v * 100).roundToInt()}%"

// The ratios the daemon tries, named by the framerates behind them.
private val FPS =
  listOf(
    23.976 / 24 to "24 → 23.976 fps",
    24 / 23.976 to "23.976 → 24 fps",
    23.976 / 25 to "25 → 23.976 fps",
    25 / 23.976 to "23.976 → 25 fps",
    24.0 / 25 to "25 → 24 fps",
    25.0 / 24 to "24 → 25 fps",
  )

private fun rateLabel(rate: Double) =
  FPS.firstOrNull { abs(it.first - rate) < 1e-6 }?.second ?: "×%.4f".format(Locale.ROOT, rate)

// ---- episodes ----------------------------------------------------------------

// The season being watched, one line an episode, on the one that plays. With more seasons than
// one the heading is a row that ←/→ turn.
@Composable
fun EpisodesPanel(
  seasons: List<Season>,
  playing: String,
  progress: Float,
  // The files there are to play, by key.
  playable: Set<String>,
  watched: List<WatchView>,
  url: (String) -> String,
  onPick: (String) -> Unit,
  modifier: Modifier = Modifier,
) {
  val here = seasons.indexOfFirst { s -> s.episodes.any { it.key == playing } }.coerceAtLeast(0)
  var at by remember { mutableStateOf(here) }
  val season = seasons.getOrNull(at)
  val first = remember { FocusRequester() }
  LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
  val target = season?.episodes?.let { list -> list.firstOrNull { it.key == playing } ?: list.firstOrNull() }?.key
  Panel(stringResource(R.string.episodes), modifier) {
    val title = season?.let { stringResource(R.string.season_n, it.season) } ?: stringResource(R.string.loading)
    if (seasons.size > 1)
      StepRow(
        stringResource(R.string.season),
        title,
        less = at > 0,
        more = at < seasons.lastIndex,
        onStep = {
          val to = (at + it).coerceIn(seasons.indices)
          val moved = to != at
          at = to
          moved
        },
        ends = @Composable { StepIcon(Lucide.ChevronLeft) } to @Composable { StepIcon(Lucide.ChevronRight) },
      )
    else
      Text(
        title,
        style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp),
        modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 6.dp, bottom = 4.dp),
      )
    season?.episodes?.forEach { e ->
      EpisodeRow(
        e,
        playing = e.key == playing,
        progress = progress,
        playable = e.key in playable,
        mark = watched.firstOrNull { it.key == e.key },
        url = url,
        onPick = { onPick(e.key) },
        modifier = if (e.key == target) Modifier.focusRequester(first) else Modifier,
      )
    }
  }
}

@Composable
private fun EpisodeRow(
  e: EpisodeView,
  playing: Boolean,
  progress: Float,
  playable: Boolean,
  mark: WatchView?,
  url: (String) -> String,
  onPick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val reached =
    when {
      playing -> progress
      mark?.watched == true -> 1f
      else -> mark?.duration?.let { (mark.position / it).toFloat() } ?: 0f
    }
  val able = playable || playing
  PanelRow(
    modifier.alpha(if (able) 1f else 0.5f).semantics(mergeDescendants = true) {
      selected = playing
      if (!able) disabled()
    },
    // Not to be played, but still to be read: the row keeps its place under the remote.
    onClick = { if (able) onPick() },
    current = playing,
  ) {
    Box(
      Modifier.padding(vertical = 2.dp)
        .size(84.dp, 47.dp)
        .clip(MaterialTheme.shapes.extraSmall)
        .background(Palette.muted),
    ) {
      if (e.still != null)
        AsyncImage(
          model = url(e.still),
          contentDescription = null,
          contentScale = ContentScale.Crop,
          modifier = Modifier.matchParentSize(),
        )
      if (reached > 0f)
        Box(
          Modifier.align(Alignment.BottomStart)
            .fillMaxWidth(reached.coerceIn(0f, 1f))
            .height(3.dp)
            .background(Palette.brand),
        )
    }
    Spacer(Modifier.width(12.dp))
    Column(Modifier.weight(1f)) {
      Text(
        "${e.episode}. ${e.title ?: episodeLabel(e.key)}",
        style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
      Text(
        if (playing) stringResource(R.string.playing) else episodeNote(e, playable, mark),
        style = MaterialTheme.typography.labelMedium,
        color = Quiet,
        maxLines = 1,
      )
    }
  }
}

@Composable
private fun episodeNote(e: EpisodeView, playable: Boolean, mark: WatchView?): String {
  val date = e.aired?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
  val today = LocalDate.now()
  return downloadNote(e)
    ?: when {
      mark?.watched == true -> stringResource(R.string.watched)
      mark?.duration != null && mark.position > 0 ->
        stringResource(R.string.time_left, runtime(((mark.duration - mark.position) / 60).toInt().coerceAtLeast(1))!!)
      playable -> runtime(e.runtimeMin).orEmpty()
      date == null -> stringResource(R.string.tba)
      !date.isAfter(today) -> stringResource(R.string.missing)
      date == today.plusDays(1) -> stringResource(R.string.airs_tomorrow)
      else -> stringResource(R.string.airs, humanDate(date))
    }
}

// "Downloading, 42%", or nothing for an episode that is not on its way: one that is here while the
// rest of its pack is not, too.
@Composable
fun downloadNote(e: EpisodeView?): String? =
  if (e?.active != true || (e.progress ?: 0.0) >= 1) null
  else
    e.progress?.let { stringResource(R.string.downloading_percent, percent(it.toFloat())) }
      ?: stringResource(R.string.downloading)
