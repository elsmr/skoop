package io.github.elsmr.skoop.ui

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import io.github.elsmr.skoop.net.Daemon
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Shapes
import androidx.tv.material3.Typography
import androidx.tv.material3.darkColorScheme
import io.github.elsmr.skoop.R

// The web app's dark palette (packages/web/src/index.css, oklch → sRGB).
// Crimson is the one brand colour; green/blue/amber are states.
object Palette {
  val background = Color(0xFF040404)
  val foreground = Color(0xFFFAFAFA)
  val card = Color(0xFF0D0D0D)
  val primary = Color(0xFFC2152F)
  val muted = Color(0xFF1B1B1B)
  val mutedForeground = Color(0xFF8F8F8F)
  val accent = Color(0xFF1F1F1F)
  val destructive = Color(0xFFF45249)
  val ring = Color(0xFFFC425D)
  val success = Color(0xFF22C373)
  val info = Color(0xFF0088F2)
  val warning = Color(0xFFF3B01D)
  val border = Color.White.copy(alpha = 0.10f)
  val glowA = Color(0xFFC10021)
  val glowB = Color(0xFFCC2B0E)
}

val Inter = FontFamily(
  Font(R.font.inter_regular, FontWeight.Normal),
  Font(R.font.inter_medium, FontWeight.Medium),
  Font(R.font.inter_semibold, FontWeight.SemiBold),
)
val Fredoka = FontFamily(Font(R.font.fredoka, FontWeight.Bold))

// A 1080p TV is xhdpi (1 sp = 2 px), so the web's pixel sizes carry over as
// sp and come out at the couch scale Google's TV guidance asks for.
private val base = TextStyle(fontFamily = Inter, color = Palette.foreground)
private val type = Typography(
  displayLarge = base.copy(fontSize = 44.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-1).sp),
  displaySmall = base.copy(fontSize = 28.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.5).sp),
  headlineMedium = base.copy(fontSize = 24.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.4).sp),
  headlineSmall = base.copy(fontSize = 20.sp, fontWeight = FontWeight.Medium),
  titleLarge = base.copy(fontSize = 18.sp, fontWeight = FontWeight.Medium),
  titleMedium = base.copy(fontSize = 15.sp, fontWeight = FontWeight.Medium),
  bodyLarge = base.copy(fontSize = 15.sp),
  bodyMedium = base.copy(fontSize = 13.sp),
  bodySmall = base.copy(fontSize = 12.sp),
  labelLarge = base.copy(fontSize = 13.sp, fontWeight = FontWeight.Medium),
  labelMedium = base.copy(fontSize = 12.sp, fontWeight = FontWeight.Medium),
  labelSmall = base.copy(fontSize = 11.sp, fontWeight = FontWeight.Medium),
)

// --radius: 0.625rem; sm/md/lg/xl step by 2px as the web does.
private val shapes = Shapes(
  extraSmall = RoundedCornerShape(6.dp),
  small = RoundedCornerShape(8.dp),
  medium = RoundedCornerShape(10.dp),
  large = RoundedCornerShape(14.dp),
  extraLarge = RoundedCornerShape(20.dp),
)

// Card hover/focus spring from TitleCard.tsx: stiffness 380, damping 32, mass 0.8.
val CardSpring = spring<Float>(dampingRatio = 0.83f, stiffness = 380f)
val GentleSpring = spring<Float>(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow)

// The one daemon this app talks to, for anything that needs an absolute URL.
val LocalDaemon = staticCompositionLocalOf<Daemon> { error("no daemon") }

@Composable
fun SkoopTheme(content: @Composable () -> Unit) {
  MaterialTheme(
    colorScheme = darkColorScheme(
      primary = Palette.primary,
      onPrimary = Palette.foreground,
      background = Palette.background,
      onBackground = Palette.foreground,
      surface = Palette.card,
      onSurface = Palette.foreground,
      surfaceVariant = Palette.muted,
      onSurfaceVariant = Palette.mutedForeground,
      secondaryContainer = Palette.accent,
      onSecondaryContainer = Palette.foreground,
      error = Palette.destructive,
      border = Palette.border,
      borderVariant = Palette.ring,
    ),
    typography = type,
    shapes = shapes,
    content = content,
  )
}
