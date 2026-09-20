package dev.skoop.tv.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import dev.skoop.tv.net.Daemon

// 2c replaces this.
@Composable
fun PlayerScreen(daemon: Daemon, imdbId: String, key: String, startAt: Double, title: String, onExit: () -> Unit) {
  Centered(Modifier.fillMaxSize()) { Text("Player: $title $key from ${clock(startAt)}", style = MaterialTheme.typography.headlineSmall) }
}
