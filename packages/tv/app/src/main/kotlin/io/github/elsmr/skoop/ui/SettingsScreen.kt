package io.github.elsmr.skoop.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.composables.icons.lucide.LogOut
import com.composables.icons.lucide.Lucide
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.Device
import kotlinx.coroutines.launch

// Who this TV is, where it looks, and the way out. Everything about how
// things look (subtitle style) lives in the player, where the effect shows.
@Composable
fun SettingsScreen(daemon: Daemon, device: Device, onBack: () -> Unit, onSignedOut: () -> Unit) {
  val haze = remember { HazeState() }
  val scope = rememberCoroutineScope()
  var busy by remember { mutableStateOf(false) }
  var confirm by remember { mutableStateOf(false) }
  val first = remember { FocusRequester() }
  LaunchedEffect(Unit) { runCatching { first.requestFocus() } }

  Box(Modifier.fillMaxSize()) {
    Column(
      Modifier.fillMaxSize()
        .hazeSource(haze)
        .padding(start = PageX, end = PageX, top = BarHeight + 28.dp)
        .widthIn(max = 640.dp)
    ) {
      Fact(stringResource(R.string.signed_in_as_label), daemon.userName ?: "—")
      Fact(stringResource(R.string.daemon_label), daemon.base ?: "—")
      Fact(
        stringResource(R.string.this_tv_label),
        listOfNotNull(device.name, device.model?.takeIf { it != device.name }).joinToString(" · "),
      )
      Spacer(Modifier.height(8.dp))
      Text(
        stringResource(R.string.devices_hint),
        style = MaterialTheme.typography.bodySmall,
        color = Palette.mutedForeground,
      )
      Spacer(Modifier.height(24.dp))
      SkoopButton(
        stringResource(if (busy) R.string.signing_out else R.string.sign_out),
        icon = Lucide.LogOut,
        primary = false,
        onClick = { if (!busy) confirm = true },
        modifier = Modifier.focusRequester(first),
      )
    }
    GlassBar(haze, Modifier.align(Alignment.TopStart)) {
      BackButton(stringResource(R.string.library), onBack)
      Spacer(Modifier.width(12.dp))
      Text(stringResource(R.string.settings), style = MaterialTheme.typography.labelLarge)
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
                  daemon.signOut()
                  onSignedOut()
                }
              },
            stringResource(R.string.cancel) to { confirm = false },
          ),
      )
  }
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
    Text(value, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
  }
}
