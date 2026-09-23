package io.github.elsmr.skoop.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import dev.chrisbanes.haze.HazeInputScale
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect

// 10-foot layout: the web's max-width page becomes overscan-safe margins.
// 48 dp is the 5% side margin; the top runs tighter than 5% (27 dp) so the
// bar sits where a panel's actual overscan ends rather than a CRT's.
val PageX = 48.dp
val PageY = 20.dp
val BarHeight = 40.dp

// index.css @utility glass: blur(20px) saturate(1.6) behind a tint (Haze has no
// saturate). Android reads a blur radius as σ ≈ 0.58·r, and the wall's posters
// are twice the web's in pixels, so 36 dp is what reads as the web's 20px.
// `glass-sm` halves it for buttons and badges, where the full blur would turn
// the small backdrop into one flat colour. The sticky headers are
// bg-background/55 glass with a hairline border below.
fun Modifier.glass(
  state: HazeState,
  tint: Color = Palette.background.copy(alpha = 0.55f),
  radius: Dp = 36.dp,
): Modifier =
  hazeEffect(state) {
    blurRadius = radius
    tints = listOf(HazeTint(tint))
    noiseFactor = 0f
    // Blur a downscaled capture of the wall; at 20 dp the difference is invisible.
    inputScale = HazeInputScale.Auto
  }

// The dark theme's --accent: translucent, so a focused row on glass keeps the blur behind it.
val Accent = Color.White.copy(alpha = 0.12f)
// The web's raised segment (bg-muted); lifted past #1B1B1B, which vanished on a TV's black.
val Raised = Color.White.copy(alpha = 0.2f)

@Composable
fun GlassBar(state: HazeState, modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
  Column(modifier.fillMaxWidth().glass(state)) {
    Row(
      Modifier.fillMaxWidth().height(BarHeight).padding(horizontal = PageX),
      verticalAlignment = Alignment.CenterVertically,
      content = content,
    )
    Spacer(Modifier.fillMaxWidth().height(1.dp).border(1.dp, Palette.border))
  }
}

// Ghost button, as the web's `variant="ghost"`: text that gains a surface on focus.
@Composable
fun GhostButton(
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  icon: ImageVector? = null,
  muted: Boolean = true,
) {
  val interaction = remember { MutableInteractionSource() }
  val focused by interaction.collectIsFocusedAsState()
  Surface(
    onClick = onClick,
    interactionSource = interaction,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Color.Transparent,
        focusedContainerColor = Accent,
        contentColor = if (muted) Palette.mutedForeground else Palette.foreground,
        focusedContentColor = Palette.foreground,
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.04f),
    modifier = modifier,
  ) {
    Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
      if (icon != null) {
        Icon(icon, contentDescription = null, modifier = Modifier.width(14.dp).height(14.dp))
        Spacer(Modifier.width(6.dp))
      }
      Text(label, style = MaterialTheme.typography.labelLarge)
    }
  }
}

@Composable
fun BackButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier) =
  GhostButton(label, onClick, modifier, icon = Lucide.ArrowLeft)

// Primary/secondary buttons as the web draws them: crimson fill, or the muted surface.
// Focus is a white ring, the web's focus-visible ring: no fill change reads on crimson or near-black.
@Composable
fun SkoopButton(
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  primary: Boolean = true,
  icon: ImageVector? = null,
  trailing: (@Composable () -> Unit)? = null,
  // A countdown running across the button, 0 to 1.
  fill: Float? = null,
) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = if (primary) Palette.primary else Palette.accent,
        focusedContainerColor = if (primary) Palette.primary else Palette.accent,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.foreground,
      ),
    border =
      ClickableSurfaceDefaults.border(
        focusedBorder = Border(BorderStroke(2.dp, Palette.foreground), shape = MaterialTheme.shapes.small)
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.04f),
    modifier = modifier,
  ) {
    Row(
      Modifier.drawBehind {
          if (fill != null) drawRect(Color.White.copy(alpha = 0.25f), size = size.copy(width = size.width * fill))
        }
        .padding(horizontal = 14.dp, vertical = 9.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      if (icon != null) {
        Icon(icon, contentDescription = null, modifier = Modifier.width(16.dp).height(16.dp))
        Spacer(Modifier.width(8.dp))
      }
      Text(label, style = MaterialTheme.typography.labelLarge)
      if (trailing != null) {
        Spacer(Modifier.width(8.dp))
        trailing()
      }
    }
  }
}

// lucide's play and pause as the web draws them in the player (`fill-current`): the
// 2-unit stroke with its round joins, filled in the same colour.
private fun filled(name: String, vararg d: String) =
  ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
    .apply {
      for (path in d) addPath(
        PathParser().parsePathString(path).toNodes(),
        fill = SolidColor(Color.White),
        stroke = SolidColor(Color.White),
        strokeLineWidth = 2f,
        strokeLineCap = StrokeCap.Round,
        strokeLineJoin = StrokeJoin.Round,
      )
    }
    .build()

val PlayFilled = filled("play", "M6 3 L20 12 L6 21 Z")
val PauseFilled =
  filled(
    "pause",
    "M7 4 h2 a1 1 0 0 1 1 1 v14 a1 1 0 0 1 -1 1 h-2 a1 1 0 0 1 -1 -1 v-14 a1 1 0 0 1 1 -1 Z",
    "M15 4 h2 a1 1 0 0 1 1 1 v14 a1 1 0 0 1 -1 1 h-2 a1 1 0 0 1 -1 -1 v-14 a1 1 0 0 1 1 -1 Z",
  )

// The web's pill badge over a poster: bg-black/55 glass, small white text.
@Composable
fun Pill(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
  Row(
    modifier
      .border(0.dp, Color.Transparent, CircleShape)
      .background(Color.Black.copy(alpha = 0.55f), CircleShape)
      .padding(horizontal = 8.dp, vertical = 3.dp),
    verticalAlignment = Alignment.CenterVertically,
    content = content,
  )
}

@Composable
fun Centered(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) =
  Box(modifier, contentAlignment = Alignment.Center, content = content)

// dropdown-menu.tsx for a remote: the card's ⋯ menu as a small centred sheet.
// A Dialog holds focus and takes BACK, so the wall behind it stays put.
// The long press that opened it is still held: Surface fires onLongClick on the
// key-down repeat and onClick on any key-up, so the release would land on the
// first action and run it. Key-ups are ignored until the sheet has seen a fresh key-down;
// the held key keeps auto-repeating into the sheet, so repeats don't count.
@Composable
fun ActionSheet(
  title: String,
  subtitle: String?,
  actions: List<Pair<String, () -> Unit>>,
  onDismiss: () -> Unit,
  checked: String? = null,
) {
  val first = remember { androidx.compose.ui.focus.FocusRequester() }
  var pressed by remember { mutableStateOf(false) }
  androidx.compose.ui.window.Dialog(onDismissRequest = onDismiss) {
    androidx.compose.runtime.LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
    Column(
      Modifier.onPreviewKeyEvent {
          when {
            it.key != Key.DirectionCenter && it.key != Key.Enter && it.key != Key.NumPadEnter -> false
            it.type == KeyEventType.KeyDown -> {
              if (it.nativeKeyEvent.repeatCount == 0) pressed = true
              false
            }
            else -> !pressed
          }
        }
        .width(360.dp)
        .background(Palette.card, MaterialTheme.shapes.medium)
        .border(1.dp, Palette.border, MaterialTheme.shapes.medium)
        .padding(8.dp)
    ) {
      Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
        Text(
          title,
          style = MaterialTheme.typography.titleMedium,
          maxLines = 1,
          overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
        )
        if (subtitle != null)
          Text(subtitle, style = MaterialTheme.typography.bodySmall, color = Palette.mutedForeground)
      }
      Spacer(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(1.dp).background(Palette.border))
      actions.forEachIndexed { i, (label, run) ->
        Surface(
          onClick = run,
          shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
          colors =
            ClickableSurfaceDefaults.colors(
              containerColor = Color.Transparent,
              focusedContainerColor = Accent,
              contentColor = Palette.foreground,
              focusedContentColor = Palette.foreground,
            ),
          scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
          modifier =
            Modifier.fillMaxWidth()
              .then(if (label == checked || (checked == null && i == 0)) Modifier.focusRequester(first) else Modifier),
        ) {
          Row(
            Modifier.padding(horizontal = 10.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            if (checked != null) {
              Box(Modifier.width(16.dp).height(16.dp), contentAlignment = Alignment.Center) {
                if (label == checked)
                  Icon(Lucide.Check, contentDescription = null, modifier = Modifier.width(16.dp).height(16.dp))
              }
              Spacer(Modifier.width(8.dp))
            }
            Text(label, style = MaterialTheme.typography.labelLarge)
          }
        }
      }
      if (actions.isEmpty())
        Text(
          stringResource(io.github.elsmr.skoop.R.string.nothing_to_do),
          style = MaterialTheme.typography.bodyMedium,
          color = Palette.mutedForeground,
          modifier = Modifier.padding(10.dp),
        )
    }
  }
}
