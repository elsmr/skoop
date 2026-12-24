package io.github.elsmr.skoop.ui

import android.os.Build
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.DeviceAuthorization
import io.github.elsmr.skoop.net.FoundDaemon
import io.github.elsmr.skoop.net.Mismatch
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.Poll
import io.github.elsmr.skoop.net.discoverDaemons
import io.github.elsmr.skoop.net.mismatch
import io.github.elsmr.skoop.wire.Device
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The emulator (goldfish/ranchu kernels) reaches the host machine at this address; a real box needs the LAN one.
private val emulator = Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish"

private sealed interface Step {
  data object Find : Step

  data object Address : Step

  data class Code(val auth: DeviceAuthorization) : Step

  data class Outdated(val mismatch: Mismatch) : Step

  data class Done(val name: String?) : Step
}

// Onboarding: daemons found on the network are offered first, an address is
// the fallback; then the code a person types on the web app while this
// screen polls for the token. An expired code is replaced quietly; only a
// decline or an unreachable daemon stops the loop.
@Composable
fun ConnectScreen(daemon: Daemon, device: Device, onSignedIn: () -> Unit) {
  var step by remember { mutableStateOf<Step>(Step.Find) }
  var busy by rememberSaveable { mutableStateOf<String?>(null) }
  var error by rememberSaveable { mutableStateOf<String?>(null) }
  val scope = rememberCoroutineScope()

  val connect: (String) -> Unit = { url ->
    if (busy == null) {
      busy = url
      error = null
      scope.launch {
        when (val r = daemon.probe(url)) {
          is Outcome.Err -> error = r.message
          is Outcome.Ok ->
            mismatch(r.value)?.let { step = Step.Outdated(it) }
              ?: when (val a = daemon.deviceAuthorization(device)) {
                is Outcome.Err -> error = a.message
                is Outcome.Ok -> step = Step.Code(a.value)
              }
        }
        busy = null
      }
    }
  }

  val declined = stringResource(R.string.sign_in_declined)
  Box(Modifier.fillMaxSize()) {
    Row(
      Modifier.fillMaxSize().padding(horizontal = PageX, vertical = PageY),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      // The brand column: the same on every step, so the eye has somewhere to rest.
      Column(Modifier.width(300.dp)) {
        Logo(64.dp)
        Spacer(Modifier.height(20.dp))
        Text(stringResource(R.string.welcome), style = MaterialTheme.typography.displaySmall)
        Spacer(Modifier.height(8.dp))
        Text(
          stringResource(R.string.welcome_hint),
          style = MaterialTheme.typography.bodyLarge,
          color = Palette.mutedForeground,
        )
      }
      Spacer(Modifier.width(64.dp))
      Box(Modifier.weight(1f)) {
        when (val s = step) {
          Step.Find ->
            FindStep(
              busy,
              error,
              onPick = connect,
              onManual = {
                step = Step.Address
                error = null
              },
            )
          Step.Address ->
            AddressStep(
              busy != null,
              error,
              onConnect = connect,
              onBack = {
                step = Step.Find
                error = null
              },
            )
          is Step.Code ->
            CodeStep(
              daemon,
              s.auth,
              device,
              onRenew = { step = Step.Code(it) },
              onDeclined = {
                step = Step.Find
                error = declined
              },
              onSignedIn = { step = Step.Done(daemon.userName) },
            )
          is Step.Done -> DoneStep(s.name, onSignedIn)
          is Step.Outdated -> Outdated(s.mismatch, stringResource(R.string.back)) { step = Step.Find }
        }
      }
    }
  }
}

@Composable
private fun FindStep(busy: String?, error: String?, onPick: (String) -> Unit, onManual: () -> Unit) {
  val context = LocalContext.current
  var found by remember { mutableStateOf<List<FoundDaemon>>(emptyList()) }
  var searched by remember { mutableStateOf(false) }
  LaunchedEffect(Unit) {
    launch {
      delay(4000)
      searched = true
    }
    discoverDaemons(context).collect { found = it }
  }
  val first = remember { FocusRequester() }
  LaunchedEffect(found.isNotEmpty(), searched) { runCatching { first.requestFocus() } }

  Column {
    Text(
      stringResource(
        if (found.isEmpty() && !searched) R.string.looking_for_skoop
        else if (found.isEmpty()) R.string.none_found_on_network else R.string.found_on_network,
      ),
      style = MaterialTheme.typography.titleLarge,
    )
    Spacer(Modifier.height(16.dp))
    if (found.isEmpty() && !searched) {
      Spinner()
      Spacer(Modifier.height(16.dp))
    }
    found.forEachIndexed { i, d ->
      DaemonRow(
        d,
        busy == d.url,
        onClick = { onPick(d.url) },
        modifier = if (i == 0) Modifier.focusRequester(first) else Modifier,
      )
      Spacer(Modifier.height(8.dp))
    }
    if (found.isEmpty() && searched)
      Text(
        stringResource(R.string.discovery_hint),
        style = MaterialTheme.typography.bodyMedium,
        color = Palette.mutedForeground,
      )
    Spacer(Modifier.height(16.dp))
    GhostButton(
      stringResource(R.string.enter_address_instead),
      onClick = onManual,
      modifier = if (found.isEmpty() && searched) Modifier.focusRequester(first) else Modifier,
    )
    if (error != null) {
      Spacer(Modifier.height(16.dp))
      Text(error, color = Palette.destructive, style = MaterialTheme.typography.bodyLarge)
    }
  }
}

@Composable
private fun DaemonRow(d: FoundDaemon, busy: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
  Surface(
    onClick = onClick,
    shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.medium),
    colors =
      ClickableSurfaceDefaults.colors(
        containerColor = Palette.card,
        focusedContainerColor = Palette.accent,
        contentColor = Palette.foreground,
        focusedContentColor = Palette.foreground,
      ),
    border =
      ClickableSurfaceDefaults.border(
        border =
          androidx.tv.material3.Border(
            androidx.compose.foundation.BorderStroke(1.dp, Palette.border),
            shape = MaterialTheme.shapes.medium,
          ),
      ),
    scale = ClickableSurfaceDefaults.scale(focusedScale = 1.02f),
    modifier = modifier.widthIn(max = 520.dp).fillMaxWidth(),
  ) {
    Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
      Logo(28.dp)
      Spacer(Modifier.width(14.dp))
      Column(Modifier.weight(1f)) {
        Text(d.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(
          d.url,
          style = MaterialTheme.typography.bodySmall,
          color = Palette.mutedForeground,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
      if (busy) Spinner(Modifier.size(20.dp))
    }
  }
}

private val SCHEMES = listOf("https://", "http://")

@Composable
private fun AddressStep(busy: Boolean, error: String?, onConnect: (String) -> Unit, onBack: () -> Unit) {
  var scheme by rememberSaveable { mutableStateOf(if (emulator) "http://" else "https://") }
  var host by rememberSaveable { mutableStateOf(if (emulator) "10.0.2.2:7788" else "") }
  val focus = remember { FocusRequester() }
  LaunchedEffect(Unit) { focus.requestFocus() }
  val go = { if (host.isNotBlank()) onConnect(scheme + host.trim().removePrefix("https://").removePrefix("http://")) }
  Column {
    Text(stringResource(R.string.where_is_skoop), style = MaterialTheme.typography.titleLarge)
    Spacer(Modifier.height(16.dp))
    Row(
      Modifier.widthIn(max = 560.dp).fillMaxWidth().border(1.dp, Palette.border, MaterialTheme.shapes.medium),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      // The scheme sits in its own pill; on a remote the two choices are one press apart.
      Surface(
        onClick = { scheme = SCHEMES[(SCHEMES.indexOf(scheme) + 1) % SCHEMES.size] },
        shape = ClickableSurfaceDefaults.shape(MaterialTheme.shapes.small),
        colors =
          ClickableSurfaceDefaults.colors(
            containerColor = Palette.muted,
            focusedContainerColor = Palette.accent,
            contentColor = Palette.mutedForeground,
            focusedContentColor = Palette.foreground,
          ),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
        modifier = Modifier.padding(6.dp),
      ) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
          Text(scheme, style = MaterialTheme.typography.titleMedium.copy(fontFamily = FontFamily.Monospace))
        }
      }
      BasicTextField(
        value = host,
        onValueChange = { host = it },
        singleLine = true,
        textStyle =
          MaterialTheme.typography.titleMedium.copy(color = Palette.foreground, fontFamily = FontFamily.Monospace),
        cursorBrush = SolidColor(Palette.primary),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
        keyboardActions = KeyboardActions(onGo = { go() }),
        decorationBox = { inner ->
          Box {
            if (host.isEmpty())
              Text(
                "skoop.home.lan",
                style = MaterialTheme.typography.titleMedium.copy(fontFamily = FontFamily.Monospace),
                color = Palette.mutedForeground.copy(alpha = 0.5f),
              )
            inner()
          }
        },
        modifier = Modifier.weight(1f).focusRequester(focus).padding(horizontal = 12.dp, vertical = 14.dp),
      )
    }
    Spacer(Modifier.height(16.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      SkoopButton(stringResource(if (busy) R.string.connecting else R.string.connect), onClick = go)
      GhostButton(stringResource(R.string.back), onClick = onBack)
    }
    if (error != null) {
      Spacer(Modifier.height(16.dp))
      Text(error, color = Palette.destructive, style = MaterialTheme.typography.bodyLarge)
    }
  }
}

// The web's CodeCells: one box per symbol, a dash in the middle.
@Composable
fun CodeCells(code: String, modifier: Modifier = Modifier) {
  val symbols = code.filter { it.isLetterOrDigit() }
  Row(modifier, verticalAlignment = Alignment.CenterVertically) {
    symbols.forEachIndexed { i, c ->
      if (i == symbols.length / 2)
        Box(
          Modifier.padding(horizontal = 6.dp)
            .size(width = 14.dp, height = 4.dp)
            .background(Palette.mutedForeground.copy(alpha = 0.5f), MaterialTheme.shapes.extraSmall),
        )
      Box(
        Modifier.padding(horizontal = 3.dp)
          .size(width = 52.dp, height = 64.dp)
          .border(2.dp, Palette.foreground.copy(alpha = 0.25f), MaterialTheme.shapes.medium)
          .background(Palette.card, MaterialTheme.shapes.medium),
        contentAlignment = Alignment.Center,
      ) {
        Text(
          c.toString(),
          style = MaterialTheme.typography.displaySmall.copy(fontWeight = FontWeight.Bold),
          color = Palette.primary,
        )
      }
    }
  }
}

@Composable
private fun CodeStep(
  daemon: Daemon,
  auth: DeviceAuthorization,
  device: Device,
  onRenew: (DeviceAuthorization) -> Unit,
  onDeclined: () -> Unit,
  onSignedIn: () -> Unit,
) {
  var note by rememberSaveable { mutableStateOf<String?>(null) }
  LaunchedEffect(auth.device_code) {
    var wait = auth.interval.coerceAtLeast(1) * 1000L
    while (true) {
      delay(wait)
      when (val p = daemon.pollToken(auth.device_code)) {
        Poll.Pending -> note = null
        Poll.SlowDown -> wait += 5_000
        Poll.SignedIn -> {
          daemon.whoami()
          return@LaunchedEffect onSignedIn()
        }
        Poll.Denied -> return@LaunchedEffect onDeclined()
        Poll.Expired ->
          when (val a = daemon.deviceAuthorization(device)) {
            is Outcome.Ok -> return@LaunchedEffect onRenew(a.value)
            is Outcome.Err -> note = a.message
          }
        is Poll.Failed -> note = p.message
      }
    }
  }
  Column {
    Text(stringResource(R.string.sign_in_on_phone), style = MaterialTheme.typography.titleLarge)
    Spacer(Modifier.height(20.dp))
    CodeCells(auth.user_code)
    Spacer(Modifier.height(24.dp))
    Step(1, stringResource(R.string.step_open, auth.verification_uri.removeSuffix("/activate")))
    Step(2, stringResource(R.string.step_choose))
    Step(3, stringResource(R.string.step_type))
    Spacer(Modifier.height(20.dp))
    Text(
      stringResource(R.string.appears_as, device.name),
      style = MaterialTheme.typography.bodyMedium,
      color = Palette.mutedForeground,
    )
    Spacer(Modifier.height(6.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
      if (note == null) {
        Spinner(Modifier.size(16.dp))
        Spacer(Modifier.width(10.dp))
      }
      Text(
        note ?: stringResource(R.string.waiting),
        style = MaterialTheme.typography.bodyLarge,
        color = if (note == null) Palette.mutedForeground else Palette.destructive,
      )
    }
  }
}

// This app and the server speak API levels the other does not; which one to update, and a way on.
@Composable
fun Outdated(mismatch: Mismatch, action: String, onAction: () -> Unit) {
  val focus = remember { FocusRequester() }
  LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
  val server = mismatch == Mismatch.ServerTooOld
  Column(Modifier.widthIn(max = 560.dp)) {
    Text(
      stringResource(if (server) R.string.update_server else R.string.update_app),
      style = MaterialTheme.typography.titleLarge,
    )
    Spacer(Modifier.height(10.dp))
    Text(
      stringResource(if (server) R.string.update_server_hint else R.string.update_app_hint),
      style = MaterialTheme.typography.bodyLarge,
      color = Palette.mutedForeground,
    )
    Spacer(Modifier.height(20.dp))
    SkoopButton(action, onClick = onAction, modifier = Modifier.focusRequester(focus))
  }
}

@Composable
private fun DoneStep(name: String?, onContinue: () -> Unit) {
  LaunchedEffect(Unit) {
    delay(1800)
    onContinue()
  }
  Column {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(
        Modifier.size(40.dp)
          .background(Palette.success.copy(alpha = 0.15f), androidx.compose.foundation.shape.CircleShape),
        contentAlignment = Alignment.Center,
      ) {
        Icon(Lucide.Check, contentDescription = null, tint = Palette.success, modifier = Modifier.size(22.dp))
      }
      Spacer(Modifier.width(14.dp))
      Text(
        if (name != null) stringResource(R.string.signed_in_as, name) else stringResource(R.string.signed_in),
        style = MaterialTheme.typography.titleLarge,
      )
    }
    Spacer(Modifier.height(10.dp))
    Text(
      stringResource(R.string.signed_in_hint),
      style = MaterialTheme.typography.bodyMedium,
      color = Palette.mutedForeground,
    )
  }
}

@Composable
private fun Step(n: Int, text: String) {
  Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
    Box(
      Modifier.size(24.dp).background(Palette.muted, androidx.compose.foundation.shape.CircleShape),
      contentAlignment = Alignment.Center,
    ) {
      Text("$n", style = MaterialTheme.typography.labelMedium, color = Palette.mutedForeground)
    }
    Spacer(Modifier.width(12.dp))
    Text(text, style = MaterialTheme.typography.titleMedium, color = Palette.foreground)
  }
}

@Composable
fun Spinner(modifier: Modifier = Modifier) {
  val t = androidx.compose.animation.core.rememberInfiniteTransition(label = "spin")
  val a by
    t.animateFloat(
      initialValue = 0f,
      targetValue = 360f,
      animationSpec =
        androidx.compose.animation.core.infiniteRepeatable(
          androidx.compose.animation.core.tween<Float>(900, easing = androidx.compose.animation.core.LinearEasing),
        ),
      label = "a",
    )
  // Read in the layer, not in composition: the ring spins without recomposing every frame.
  Box(
    modifier
      .size(28.dp)
      .graphicsLayer { rotationZ = a }
      .border(
        3.dp,
        androidx.compose.ui.graphics.Brush.sweepGradient(
          listOf(Color.Transparent, Palette.foreground.copy(alpha = 0.8f)),
        ),
        androidx.compose.foundation.shape.CircleShape,
      ),
  )
}
