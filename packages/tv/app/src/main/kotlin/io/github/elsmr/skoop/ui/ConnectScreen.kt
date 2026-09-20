package io.github.elsmr.skoop.ui

import android.os.Build
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.DeviceAuthorization
import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.Poll
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The emulator (goldfish/ranchu kernels) reaches the host machine at this address; a real box needs the LAN one.
private val emulator = Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish"
private val suggested = if (emulator) "http://10.0.2.2:7788" else ""

// Two steps: where the daemon is, then the code a person types on the web
// app while this screen polls for the token. An expired code is replaced
// quietly; only a decline or an unreachable daemon stops the loop.
@Composable
fun ConnectScreen(daemon: Daemon, onSignedIn: () -> Unit) {
  var address by rememberSaveable { mutableStateOf(daemon.base ?: suggested) }
  var probing by rememberSaveable { mutableStateOf(false) }
  var error by rememberSaveable { mutableStateOf<String?>(null) }
  var auth by rememberSaveable { mutableStateOf<DeviceAuthorization?>(null) }
  val scope = rememberCoroutineScope()

  val connect: () -> Unit = {
    if (!probing) {
      probing = true
      error = null
      scope.launch {
        when (val r = daemon.probe(address)) {
          is Outcome.Err -> error = r.message
          is Outcome.Ok -> when (val a = daemon.deviceAuthorization()) {
            is Outcome.Err -> error = a.message
            is Outcome.Ok -> auth = a.value
          }
        }
        probing = false
      }
    }
  }

  val declined = stringResource(R.string.sign_in_declined)
  val pending = auth
  if (pending == null) AddressStep(address, { address = it }, probing, error, connect)
  else CodeStep(daemon, pending, onRenew = { auth = it }, onDeclined = { auth = null; error = declined }, onSignedIn = onSignedIn)
}

@Composable
private fun AddressStep(address: String, onAddress: (String) -> Unit, busy: Boolean, error: String?, onConnect: () -> Unit) {
  val focus = FocusRequester()
  LaunchedEffect(Unit) { focus.requestFocus() }
  Column(
    Modifier.fillMaxSize().padding(horizontal = PageX, vertical = PageY),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(stringResource(R.string.where_is_skoop), style = MaterialTheme.typography.displaySmall)
    Spacer(Modifier.height(8.dp))
    Text(
      stringResource(R.string.address_hint),
      style = MaterialTheme.typography.bodyLarge,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Spacer(Modifier.height(22.dp))
    BasicTextField(
      value = address,
      onValueChange = onAddress,
      singleLine = true,
      textStyle = MaterialTheme.typography.headlineSmall.copy(
        color = MaterialTheme.colorScheme.onSurface,
        fontFamily = FontFamily.Monospace,
        textAlign = TextAlign.Center,
      ),
      cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
      keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
      keyboardActions = KeyboardActions(onGo = { onConnect() }),
      modifier = Modifier
        .focusRequester(focus)
        .widthIn(min = 360.dp)
        .border(1.dp, Palette.border, MaterialTheme.shapes.medium)
        .padding(horizontal = 16.dp, vertical = 12.dp),
    )
    Spacer(Modifier.height(16.dp))
    Button(onClick = onConnect, enabled = !busy && address.isNotBlank()) {
      Text(if (busy) "Connecting…" else "Connect")
    }
    if (error != null) {
      Spacer(Modifier.height(16.dp))
      Text(error, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyLarge)
    }
  }
}

@Composable
private fun CodeStep(
  daemon: Daemon,
  auth: DeviceAuthorization,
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
        Poll.SignedIn -> return@LaunchedEffect onSignedIn()
        Poll.Denied -> return@LaunchedEffect onDeclined()
        Poll.Expired -> when (val a = daemon.deviceAuthorization()) {
          is Outcome.Ok -> return@LaunchedEffect onRenew(a.value)
          is Outcome.Err -> note = a.message
        }
        is Poll.Failed -> note = p.message
      }
    }
  }
  Column(
    Modifier.fillMaxSize().padding(horizontal = PageX, vertical = PageY),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(stringResource(R.string.sign_in_on_phone), style = MaterialTheme.typography.displaySmall)
    Spacer(Modifier.height(22.dp))
    Text(
      auth.user_code,
      style = MaterialTheme.typography.displayLarge.copy(fontFamily = FontFamily.Monospace, letterSpacing = 4.sp),
      color = MaterialTheme.colorScheme.primary,
    )
    Spacer(Modifier.height(22.dp))
    Column(horizontalAlignment = Alignment.Start, modifier = Modifier.width(400.dp)) {
      Step(1, stringResource(R.string.step_open, auth.verification_uri.removeSuffix("/activate")))
      Step(2, stringResource(R.string.step_choose))
      Step(3, stringResource(R.string.step_type))
    }
    Spacer(Modifier.height(22.dp))
    Text(
      note ?: stringResource(R.string.waiting),
      style = MaterialTheme.typography.bodyLarge,
      color = if (note == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
    )
  }
}

@Composable
private fun Step(n: Int, text: String) {
  Text(
    "$n.  $text",
    style = MaterialTheme.typography.titleLarge,
    color = MaterialTheme.colorScheme.onSurface,
    modifier = Modifier.padding(vertical = 4.dp),
  )
}
