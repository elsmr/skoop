package dev.skoop.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.darkColorScheme
import dev.skoop.tv.ui.ConnectScreen
import dev.skoop.tv.ui.HomeScreen

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val daemon = (application as Skoop).daemon
    setContent {
      MaterialTheme(colorScheme = darkColorScheme()) {
        var signedIn by rememberSaveable { mutableStateOf(daemon.signedIn) }
        // Surface sets the content colour the texts inherit; a bare Box would leave them black.
        Surface(Modifier.fillMaxSize(), colors = androidx.tv.material3.SurfaceDefaults.colors(containerColor = MaterialTheme.colorScheme.background)) {
          if (signedIn) HomeScreen(daemon, onSignedOut = { signedIn = false })
          else ConnectScreen(daemon, onSignedIn = { signedIn = true })
        }
      }
    }
  }
}
