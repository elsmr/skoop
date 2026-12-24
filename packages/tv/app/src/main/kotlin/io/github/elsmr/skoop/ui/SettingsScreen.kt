package io.github.elsmr.skoop.ui

import android.content.Context
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Switch
import androidx.tv.material3.Text
import com.composables.icons.lucide.Captions
import com.composables.icons.lucide.LogOut
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Play
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.Tv
import com.composables.icons.lucide.User
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.player.BACKDROP_NAMES
import io.github.elsmr.skoop.player.COLOUR_NAMES
import io.github.elsmr.skoop.player.Cue
import io.github.elsmr.skoop.player.EDGE_NAMES
import io.github.elsmr.skoop.player.PRESET_NAMES
import io.github.elsmr.skoop.player.SUBTITLE_COLORS
import io.github.elsmr.skoop.player.SUBTITLE_OPACITIES
import io.github.elsmr.skoop.player.SUBTITLE_PRESETS
import io.github.elsmr.skoop.player.SUBTITLE_SIZES
import io.github.elsmr.skoop.player.SubtitleOverlay
import io.github.elsmr.skoop.player.SubtitleStyle
import io.github.elsmr.skoop.player.loadPlayback
import io.github.elsmr.skoop.player.loadSubtitleStyle
import io.github.elsmr.skoop.player.presetOf
import io.github.elsmr.skoop.player.presetStyle
import io.github.elsmr.skoop.player.savePlayback
import io.github.elsmr.skoop.player.saveSubtitleStyle
import io.github.elsmr.skoop.wire.Device
import io.github.elsmr.skoop.wire.UserPrefs
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

// Settings → General / Subtitles on the web, for a remote: sections down the left,
// the one in focus laid out on the right. What is about this screen (how subtitles
// look, how playback behaves) stays on the box; what is about the person (SDH,
// ratings) goes to the daemon and follows the account.
private enum class Section(@StringRes val label: Int, val icon: ImageVector) {
  Subtitles(R.string.subtitles, Lucide.Captions),
  Playback(R.string.playback, Lucide.Play),
  Account(R.string.account, Lucide.User),
  ThisTv(R.string.this_tv, Lucide.Tv),
}

// The page is one item of the home's column, sized to exactly what is left under the nav so
// the column never has to scroll and the sidebar stays; a section taller than that scrolls
// on its own. Sized from the screen, not fillParentMaxHeight: the column's 400 dp of bottom
// padding comes off that. The column itself does not pin while this page is up.
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun SettingsScreen(live: Live, device: Device, onSignedOut: () -> Unit) {
  var section by rememberSaveable { mutableStateOf(Section.Subtitles) }
  val pills = remember { Section.entries.associateWith { FocusRequester() } }
  Row(
    Modifier.fillMaxWidth()
      .height(LocalConfiguration.current.screenHeightDp.dp - PageY * 2 - BarHeight - ShelfGap)
      .padding(start = PageX, end = PageX, top = 20.dp)
      .focusProperties { onEnter = { pills.getValue(section).requestFocus() } }
      .focusGroup(),
  ) {
    // Below the last pill or row there is nothing; the search would otherwise wander into the
    // other pane. LEFT out of a section goes back to its own pill, not the nearest one, which
    // would swap the content under the remote.
    val stop = { dir: FocusDirection ->
      if (dir == FocusDirection.Down) FocusRequester.Cancel else FocusRequester.Default
    }
    Column(
      Modifier.width(200.dp).focusProperties { exit = stop }.focusGroup(),
      verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
      Section.entries.forEach { s ->
        SectionPill(
          s,
          selected = section == s,
          onClick = { section = s },
          modifier =
            Modifier.fillMaxWidth().focusRequester(pills.getValue(s)).onFocusChanged { if (it.isFocused) section = s },
        )
      }
    }
    Spacer(Modifier.width(32.dp))
    Column(
      Modifier.weight(1f)
        .widthIn(max = 640.dp)
        .verticalScroll(rememberScrollState())
        .focusProperties { exit = { dir -> if (dir == FocusDirection.Left) pills.getValue(section) else stop(dir) } }
        .focusGroup(),
    ) {
      when (section) {
        Section.Subtitles -> SubtitlesSection()
        Section.Playback -> PlaybackSection()
        Section.Account -> AccountSection(live)
        Section.ThisTv -> ThisTvSection(live, device, onSignedOut)
      }
    }
  }
}

// Settings.tsx's tab list: the web's icon and label, as a TabPill with room for a finger.
@Composable
private fun SectionPill(s: Section, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = if (selected) Palette.accent else Color.Transparent,
        focusedContainerColor = Palette.foreground,
        contentColor = if (selected) Palette.foreground else Palette.mutedForeground,
        focusedContentColor = Palette.background,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = modifier,
  ) {
    Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
      Icon(s.icon, contentDescription = null, modifier = Modifier.size(16.dp))
      Spacer(Modifier.width(10.dp))
      Text(stringResource(s.label), style = MaterialTheme.typography.labelLarge)
    }
  }
}

// The style for each range, edited in place with the sample above showing the result.
@Composable
private fun SubtitlesSection() {
  val context = LocalContext.current
  val prefs = remember { context.getSharedPreferences("subtitles", Context.MODE_PRIVATE) }
  var hdr by rememberSaveable { mutableStateOf(false) }
  var styles by remember {
    mutableStateOf(mapOf(false to loadSubtitleStyle(prefs, false), true to loadSubtitleStyle(prefs, true)))
  }
  val style = styles.getValue(hdr)
  val set = { s: SubtitleStyle ->
    styles = styles + (hdr to s)
    saveSubtitleStyle(prefs, hdr, s)
  }
  var picking by remember { mutableStateOf<String?>(null) }

  val presetNames = PRESET_NAMES.mapValues { stringResource(it.value) }
  val colourNames = COLOUR_NAMES.mapValues { stringResource(it.value) }
  val edgeNames = EDGE_NAMES.mapValues { stringResource(it.value) }
  val backdropNames = BACKDROP_NAMES.mapValues { stringResource(it.value) }
  val preset = presetOf(style, hdr)
  val presetName = preset?.let { presetNames.getValue(it) } ?: stringResource(R.string.custom)
  val colourName = colourNames[style.color] ?: "#%06X".format(style.color.toArgb() and 0xFFFFFF)
  val sizeName = SUBTITLE_SIZES.firstOrNull { it.first == style.size }?.second ?: percent(style.size)

  Preview(style, hdr, onRange = { hdr = it })
  Spacer(Modifier.height(8.dp))
  PickerRow(stringResource(R.string.preset), presetName) { picking = "preset" }
  PickerRow(stringResource(R.string.size), sizeName) { picking = "size" }
  PickerRow(stringResource(R.string.colour), colourName, swatch = style.color) { picking = "color" }
  PickerRow(stringResource(R.string.edge), edgeNames.getValue(style.edge)) { picking = "edge" }
  PickerRow(stringResource(R.string.background), backdropNames.getValue(style.background)) { picking = "background" }
  PickerRow(stringResource(R.string.brightness), percent(style.opacity)) { picking = "opacity" }

  // The sheet's rows: each option's name and what choosing it does.
  fun <V> options(values: List<V>, name: (V) -> String, pick: (V) -> Unit) = values.map { v -> name(v) to { pick(v) } }
  val (title, options, checked) =
    when (picking) {
      "preset" ->
        Triple(
          R.string.preset,
          options(SUBTITLE_PRESETS.map { it.first }, { presetNames.getValue(it) }) { set(presetStyle(it, hdr)) },
          preset?.let { presetNames.getValue(it) },
        )
      "size" ->
        Triple(
          R.string.size,
          options(SUBTITLE_SIZES, { it.second }) { set(style.copy(size = it.first)) },
          sizeName,
        )
      "color" ->
        Triple(
          R.string.colour,
          options(SUBTITLE_COLORS, { colourNames.getValue(it) }) { set(style.copy(color = it)) },
          colourName,
        )
      "edge" ->
        Triple(
          R.string.edge,
          options(EDGE_NAMES.keys.toList(), { edgeNames.getValue(it) }) { set(style.copy(edge = it)) },
          edgeNames.getValue(style.edge),
        )
      "background" ->
        Triple(
          R.string.background,
          options(BACKDROP_NAMES.keys.toList(), { backdropNames.getValue(it) }) { set(style.copy(background = it)) },
          backdropNames.getValue(style.background),
        )
      "opacity" ->
        Triple(
          R.string.brightness,
          options(SUBTITLE_OPACITIES, ::percent) { set(style.copy(opacity = it)) },
          percent(style.opacity),
        )
      else -> return
    }
  ActionSheet(
    title = stringResource(title),
    subtitle = if (hdr) "HDR" else null,
    onDismiss = { picking = null },
    checked = checked,
    actions =
      options.map { (name, pick) ->
        name to
          {
            pick()
            picking = null
          }
      },
  )
}

// .sub-preview: a night-blue field with a cool glow top-left and a warm one bottom-right,
// the sample line sized as it would be on the screen behind, SDR / HDR pills in the corner.
// Literal colours, as in index.css: a stand-in film frame, not the UI.
@Composable
private fun Preview(style: SubtitleStyle, hdr: Boolean, onRange: (Boolean) -> Unit) {
  val screen = LocalConfiguration.current.let { minOf(it.screenWidthDp, it.screenHeightDp).dp }
  val sample = stringResource(R.string.subtitle_sample)
  Box(
    Modifier.fillMaxWidth().height(176.dp).clip(MaterialTheme.shapes.small).drawBehind {
      drawRect(Color(0xFF0B0F1A))
      val glow = { c: Color, at: Offset, r: Float ->
        drawRect(Brush.radialGradient(listOf(c, Color.Transparent), center = at, radius = r))
      }
      glow(Color(0xFF3A5A8A).copy(alpha = 0.7f), Offset(size.width * 0.2f, size.height * 0.05f), size.width * 0.45f)
      glow(Color(0xFF6A4A3A).copy(alpha = 0.55f), Offset(size.width * 0.9f, size.height * 1f), size.width * 0.4f)
    },
  ) {
    SubtitleOverlay(listOf(Cue(0.0, 1.0, text = sample)), style, raised = false, screen = screen)
    Row(
      Modifier.align(Alignment.TopEnd).padding(8.dp).focusGroup(),
      horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
      TabPill("SDR", selected = !hdr, onClick = { onRange(false) })
      TabPill("HDR", selected = hdr, onClick = { onRange(true) })
    }
  }
}

@Composable
private fun PlaybackSection() {
  val context = LocalContext.current
  val prefs = remember { context.getSharedPreferences("subtitles", Context.MODE_PRIVATE) }
  var playback by remember { mutableStateOf(loadPlayback(prefs)) }
  val set = { p: io.github.elsmr.skoop.player.Playback ->
    playback = p
    savePlayback(prefs, p)
  }
  SwitchRow(
    stringResource(R.string.autoplay_title),
    stringResource(R.string.autoplay_hint),
    playback.autoplay,
  ) {
    set(playback.copy(autoplay = it))
  }
  SwitchRow(
    stringResource(R.string.auto_skip_title),
    stringResource(R.string.auto_skip_hint),
    playback.autoSkip,
  ) {
    set(playback.copy(autoSkip = it))
  }
  SwitchRow(
    stringResource(R.string.subtitles_on_title),
    stringResource(R.string.subtitles_on_hint),
    playback.subtitlesOn,
  ) {
    set(playback.copy(subtitlesOn = it))
  }
}

// The account's choices the TV can act on. A change shows at once and is sent after;
// the daemon's reply, or its refusal, is what the flow settles on.
@Composable
private fun AccountSection(live: Live) {
  val scope = rememberCoroutineScope()
  val prefs by live.prefs.collectAsStateWithLifecycle()
  val snap by live.snapshot.collectAsStateWithLifecycle()
  val patch = { next: UserPrefs, body: String ->
    live.prefs.value = next
    scope.launch { live.setPrefs(body) }
    Unit
  }
  SwitchRow(stringResource(R.string.sdh_title), stringResource(R.string.sdh_hint), prefs.sdh ?: snap?.sdh ?: false) { v
    ->
    patch(prefs.copy(sdh = v), buildJsonObject { put("sdh", v) }.toString())
  }
  Spacer(Modifier.height(16.dp))
  Text(
    stringResource(R.string.ratings),
    style = MaterialTheme.typography.labelLarge,
    modifier = Modifier.padding(horizontal = 12.dp),
  )
  val on = prefs.ratings ?: RATING_SOURCES
  val names = mapOf("imdb" to "IMDb", "rottenTomatoes" to "Rotten Tomatoes", "tmdb" to "TMDB")
  RATING_SOURCES.forEach { s ->
    SwitchRow(names.getValue(s), null, s in on) { v ->
      val next = if (v) on + s else on - s
      patch(
        prefs.copy(ratings = next),
        buildJsonObject { putJsonArray("ratings") { next.forEach { add(JsonPrimitive(it)) } } }.toString(),
      )
    }
  }
  Text(
    stringResource(R.string.ratings_hint),
    style = MaterialTheme.typography.bodySmall,
    color = Palette.mutedForeground,
    modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
  )
  Spacer(Modifier.height(16.dp))
  Text(
    stringResource(R.string.languages_hint),
    style = MaterialTheme.typography.bodySmall,
    color = Palette.mutedForeground,
    modifier = Modifier.padding(horizontal = 12.dp),
  )
}

// Who this TV is, where it looks, and the way out.
@Composable
private fun ThisTvSection(live: Live, device: Device, onSignedOut: () -> Unit) {
  val scope = rememberCoroutineScope()
  var busy by remember { mutableStateOf(false) }
  var confirm by remember { mutableStateOf(false) }
  Fact(stringResource(R.string.signed_in_as_label), live.daemon.userName ?: "—")
  Fact(stringResource(R.string.daemon_label), live.daemon.base ?: "—")
  Fact(
    stringResource(R.string.this_tv_label),
    listOfNotNull(device.name, device.model?.takeIf { it != device.name }).joinToString(" · "),
  )
  val context = LocalContext.current
  Fact(
    stringResource(R.string.app_version_label),
    context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "—",
  )
  val server by produceState<String?>(null) { value = (live.daemon.status() as? Outcome.Ok)?.value?.version }
  Fact(stringResource(R.string.server_version_label), server ?: "—")
  Spacer(Modifier.height(8.dp))
  Text(
    stringResource(R.string.devices_hint),
    style = MaterialTheme.typography.bodySmall,
    color = Palette.mutedForeground,
  )
  Spacer(Modifier.height(24.dp))
  Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    SkoopButton(stringResource(R.string.reload), icon = Lucide.RefreshCw, primary = false, onClick = live::reload)
    SkoopButton(
      stringResource(if (busy) R.string.signing_out else R.string.sign_out),
      icon = Lucide.LogOut,
      primary = false,
      onClick = { if (!busy) confirm = true },
    )
  }
  if (confirm)
    ActionSheet(
      title = stringResource(R.string.sign_out_q),
      subtitle = stringResource(R.string.sign_out_hint),
      onDismiss = { confirm = false },
      actions =
        listOf(
          stringResource(R.string.sign_out) to
            {
              confirm = false
              busy = true
              scope.launch {
                live.daemon.signOut()
                onSignedOut()
              }
            },
          stringResource(R.string.cancel) to { confirm = false },
        ),
    )
}

// One setting: its name and a line on what it does, the control at the right. The
// whole row is the target; the switch itself only shows.
@Composable
private fun SettingRow(title: String, hint: String?, onClick: () -> Unit, trailing: @Composable RowScope.() -> Unit) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Color.Transparent,
        focusedContainerColor = Palette.accent,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.foreground,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(
      Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Column(Modifier.weight(1f)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        if (hint != null) Text(hint, style = MaterialTheme.typography.bodySmall, color = Palette.mutedForeground)
      }
      Spacer(Modifier.width(16.dp))
      trailing()
    }
  }
}

@Composable
private fun SwitchRow(title: String, hint: String?, checked: Boolean, onChange: (Boolean) -> Unit) =
  SettingRow(title, hint, onClick = { onChange(!checked) }) { Switch(checked = checked, onCheckedChange = null) }

@Composable
private fun PickerRow(title: String, value: String, swatch: Color? = null, onClick: () -> Unit) =
  SettingRow(title, null, onClick) {
    if (swatch != null) {
      Box(Modifier.size(12.dp).clip(androidx.compose.foundation.shape.CircleShape).background(swatch))
      Spacer(Modifier.width(8.dp))
    }
    Text(value, style = MaterialTheme.typography.labelLarge, color = Palette.mutedForeground)
    Spacer(Modifier.width(4.dp))
    Icon(ChevronRight, contentDescription = null, tint = Palette.mutedForeground, modifier = Modifier.size(16.dp))
  }

@Composable
private fun Fact(label: String, value: String) {
  Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.Top) {
    Text(
      label,
      style = MaterialTheme.typography.labelLarge,
      color = Palette.mutedForeground,
      modifier = Modifier.width(160.dp),
    )
    Text(dots(value), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
  }
}

private fun percent(v: Float) = "${Math.round(v * 100)}%"
