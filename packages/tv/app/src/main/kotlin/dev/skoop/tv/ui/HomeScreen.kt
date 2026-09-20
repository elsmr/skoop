package dev.skoop.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import dev.skoop.tv.net.Daemon
import dev.skoop.tv.net.Outcome
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray

// Placeholder until 2b: proves the session works by counting the library.
@Composable
fun HomeScreen(daemon: Daemon, onSignedOut: () -> Unit) {
  var text by remember { mutableStateOf("Loading…") }
  LaunchedEffect(Unit) {
    when (val r = daemon.get("/api/library") { Json.parseToJsonElement(it).jsonArray }) {
      is Outcome.Ok -> text = "${r.value.size} titles in your library"
      is Outcome.Err -> if (r.status == 401) onSignedOut() else text = r.message
    }
  }
  Column(
    Modifier.fillMaxSize().padding(96.dp),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(text, style = MaterialTheme.typography.displaySmall)
    Spacer(Modifier.height(32.dp))
    Button(onClick = { daemon.forget(); onSignedOut() }) { Text("Sign out") }
  }
}
