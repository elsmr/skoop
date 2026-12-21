// generated — edit packages/ui/tokens/*.json, then `bun run --cwd packages/ui tokens`
package io.github.elsmr.skoop.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

// Where the TV draws a colour differently from the web, Dark carries the TV's value.
object Tokens {
  object Light {
    val background = Color(0xFFF9F6F2)
    val foreground = Color(0xFF1E1615)
    val card = Color(0xFFFFFFFF)
    val popover = Color(0xFFFFFFFF)
    val brand = Color(0xFFBA0329)
    val secondaryForeground = Color(0xFF1E1615)
    val muted = Color(0x0F1E1615)
    val mutedForeground = Color(0xFF615956)
    val faint = Color(0xFF6F6764)
    val accent = Color(0x1A1E1615)
    val destructive = Color(0xFFBA0329)
    val border = Color(0xFFE3DDD9)
    val input = Color(0xFF8C8482)
    val highlight = Color(0xE6FFFFFF)
    val edge = Color(0xFFE3DDD9)
    val shadowKey = Color(0x143C2825)
    val shadowAmbient = Color(0x383C2825)
    val success = Color(0xFF246E3A)
    val info = Color(0xFF0082EB)
    val warning = Color(0xFF915C08)
    val cardForeground = Color(0xFF1E1615)
    val popoverForeground = Color(0xFF1E1615)
    val primary = Color(0xFFBA0329)
    val primaryForeground = Color(0xFFFFFFFF)
    val ring = Color(0xFF1E1615)
    val secondary = Color(0x1A1E1615)
    val accentForeground = Color(0xFF1E1615)
    val scrim = Color(0xFF000000)
    val scrimForeground = Color(0xFFFFFFFF)
    val shimmer = Color(0x14636363)
  }

  object Dark {
    val background = Color(0xFF110C0B)
    val foreground = Color(0xFFF4F1ED)
    val card = Color(0xFF1A1413)
    val popover = Color(0xFF231C1B)
    val brand = Color(0xFFD22539)
    val secondaryForeground = Color(0xFFF4F1ED)
    val muted = Color(0xFF201A19)
    val mutedForeground = Color(0xFFB1A9A4)
    val faint = Color(0xFF938A86)
    val accent = Color(0xFF2B2523)
    val destructive = Color(0xFFF66C6D)
    val border = Color(0xFF342C2A)
    val input = Color(0xFF706665)
    val highlight = Color(0x0FFFFFFF)
    val edge = Color(0x00000000)
    val shadowKey = Color(0x66000000)
    val shadowAmbient = Color(0x99000000)
    val success = Color(0xFF7CD591)
    val info = Color(0xFF0088F2)
    val warning = Color(0xFFF3B01D)
    val cardForeground = Color(0xFFF4F1ED)
    val popoverForeground = Color(0xFFF4F1ED)
    val primary = Color(0xFFD22539)
    val primaryForeground = Color(0xFFFFFFFF)
    val ring = Color(0xFFF4F1ED)
    val secondary = Color(0x21F4F1ED)
    val accentForeground = Color(0xFFF4F1ED)
    val scrim = Color(0xFF000000)
    val scrimForeground = Color(0xFFFFFFFF)
    val shimmer = Color(0x14636363)
  }

  object Radius {
    val xs = 2.dp
    val sm = 6.dp
    val md = 8.dp
    val lg = 10.dp
    val xl = 14.dp
    val sheet = 12.dp
  }

  // Milliseconds.
  object Duration {
    const val press = 120
    const val fast = 150
    const val base = 200
    const val slow = 300
    const val page = 420
    const val flash = 700
    const val shimmer = 1600
    const val trace = 4000
    const val drift = 40000
    const val pulse = 1800
    const val glideDelay = 1200
    const val glideHold = 1500
  }

  object Easing {
    val out = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    val std = CubicBezierEasing(0.2f, 0f, 0f, 1f)
    val emphDec = CubicBezierEasing(0.05f, 0.7f, 0.1f, 1f)
    val emphAcc = CubicBezierEasing(0.3f, 0f, 0.8f, 0.15f)
    val drawer = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
    val inOut = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)
    val pulse = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)
  }
}
