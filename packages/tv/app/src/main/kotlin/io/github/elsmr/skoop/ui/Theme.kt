package io.github.elsmr.skoop.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.LocalContentColor
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Shapes
import androidx.tv.material3.Typography
import androidx.tv.material3.darkColorScheme
import io.github.elsmr.skoop.R
import io.github.elsmr.skoop.net.Daemon

// The web app's dark palette (packages/web/src/index.css, oklch → sRGB).
// Crimson is the one brand colour; green/blue/amber are states.
object Palette {
  val background = Color.Black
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
  // Below mutedForeground, so a separator never reads as part of the words around it.
  val faint = Color(0xFF5A5A5A)
}

// Every "·" in the text as a bullet in the faint colour: the middle dot all but vanishes
// at couch distance. Strings keep the plain " · " so they read the same as the web's.
fun dots(text: String): AnnotatedString = buildAnnotatedString {
  text.split('·').forEachIndexed { i, part ->
    if (i > 0) withStyle(SpanStyle(color = Palette.faint)) { append('•') }
    append(part)
  }
}

val Fredoka = FontFamily(Font(R.font.fredoka, FontWeight.Bold))

// The system face (Roboto on Android TV), so text sits next to the launcher's without
// a change of voice. A 1080p TV is xhdpi (1 sp = 2 px), so the web's pixel sizes carry
// over as sp and come out at the couch scale Google's TV guidance asks for; tracking and
// leading follow Material 3's per size, which is what Roboto is cut for.
// No colour here: text takes the surface's content colour, so a focused pill can invert.
private val base = TextStyle(fontFamily = FontFamily.Default)
private val type =
  Typography(
    displayLarge =
      base.copy(fontSize = 44.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.5).sp, lineHeight = 52.sp),
    displaySmall = base.copy(fontSize = 28.sp, fontWeight = FontWeight.SemiBold, lineHeight = 36.sp),
    headlineMedium = base.copy(fontSize = 24.sp, fontWeight = FontWeight.SemiBold, lineHeight = 32.sp),
    headlineSmall = base.copy(fontSize = 20.sp, fontWeight = FontWeight.Medium, lineHeight = 28.sp),
    titleLarge = base.copy(fontSize = 18.sp, fontWeight = FontWeight.Medium, lineHeight = 24.sp),
    titleMedium =
      base.copy(fontSize = 15.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.15.sp, lineHeight = 22.sp),
    bodyLarge = base.copy(fontSize = 15.sp, letterSpacing = 0.5.sp, lineHeight = 22.sp),
    bodyMedium = base.copy(fontSize = 13.sp, letterSpacing = 0.25.sp, lineHeight = 20.sp),
    bodySmall = base.copy(fontSize = 12.sp, letterSpacing = 0.4.sp, lineHeight = 16.sp),
    labelLarge =
      base.copy(fontSize = 13.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.1.sp, lineHeight = 20.sp),
    labelMedium =
      base.copy(fontSize = 12.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.5.sp, lineHeight = 16.sp),
    labelSmall =
      base.copy(fontSize = 11.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.5.sp, lineHeight = 16.sp),
  )

// --radius: 0.625rem; sm/md/lg/xl step by 2px as the web does.
private val shapes =
  Shapes(
    extraSmall = RoundedCornerShape(6.dp),
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(10.dp),
    large = RoundedCornerShape(14.dp),
    extraLarge = RoundedCornerShape(20.dp),
  )

// The one daemon this app talks to, for anything that needs an absolute URL.
val LocalDaemon = staticCompositionLocalOf<Daemon> { error("no daemon") }

@Composable
fun SkoopTheme(content: @Composable () -> Unit) {
  MaterialTheme(
    colorScheme =
      darkColorScheme(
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
  ) {
    CompositionLocalProvider(LocalContentColor provides Palette.foreground, content = content)
  }
}
