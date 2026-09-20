package io.github.elsmr.skoop.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import kotlin.math.pow

// The web wordmark (wordmark.css): Fredoka Bold, five letters fanned along an arc.
@Composable
fun Wordmark(size: TextUnit = 28.sp, color: Color = Palette.foreground, modifier: Modifier = Modifier) {
  val letters = listOf("S" to (-8f to 0f), "k" to (-4f to -0.06f), "o" to (0f to -0.08f), "o" to (4f to -0.06f), "p" to (8f to 0f))
  Row(modifier) {
    letters.forEach { (ch, t) ->
      val (rot, dy) = t
      Text(
        ch,
        fontFamily = Fredoka,
        fontSize = size,
        color = color,
        letterSpacing = (-0.04f * size.value).sp,
        modifier = Modifier.graphicsLayer {
          rotationZ = rot
          translationY = dy * size.toPx()
        },
      )
    }
  }
}

// Two crimson glows drifting slowly behind the page (index.css .glow), the
// only thing the glass header has to blur on the library wall.
@Composable
fun Glow(modifier: Modifier = Modifier) {
  val t = rememberInfiniteTransition(label = "glow")
  val a by t.animateFloat(0f, 1f, infiniteRepeatable(tween(40_000, easing = LinearEasing), RepeatMode.Reverse), label = "a")
  val b by t.animateFloat(1f, 0f, infiniteRepeatable(tween(52_000, easing = LinearEasing), RepeatMode.Reverse), label = "b")
  Canvas(modifier.fillMaxSize()) {
    val r = size.maxDimension * 0.9f
    fun glow(center: Offset, color: Color, alpha: Float, scale: Float) {
      drawCircle(
        Brush.radialGradient(
          0f to color.copy(alpha = alpha),
          0.55f to color.copy(alpha = alpha / 4),
          1f to Color.Transparent,
          center = center,
          radius = r * scale,
        ),
        radius = r * scale,
        center = center,
      )
    }
    glow(Offset(-r * 0.1f + a * size.width * 0.06f, -r * 0.15f + a * size.height * 0.05f), Palette.glowA, 0.36f, 1f + 0.08f * a)
    glow(Offset(size.width + r * 0.1f - b * size.width * 0.06f, size.height + r * 0.2f - b * size.height * 0.05f), Palette.glowB, 0.28f, 1f + 0.08f * b)
  }
}

// model.ts hues(): two hues from the id, for the poster placeholder gradient.
fun hues(id: String): Pair<Int, Int> {
  var n = 7L
  for (ch in id) n = (n * 31 + ch.code) and 0xFFFFFFFFL
  return ((n % 360).toInt()) to (((n * 7 + 40) % 360).toInt())
}

// oklch → sRGB, enough for the few placeholder colours the web derives.
fun oklch(l: Float, c: Float, h: Float): Color {
  val hr = Math.toRadians(h.toDouble())
  val a = c * Math.cos(hr); val b = c * Math.sin(hr)
  val l1 = l + 0.3963377774 * a + 0.2158037573 * b
  val m1 = l - 0.1055613458 * a - 0.0638541728 * b
  val s1 = l - 0.0894841775 * a - 1.2914855480 * b
  val lc = l1.pow(3); val mc = m1.pow(3); val sc = s1.pow(3)
  val r = 4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc
  val g = -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc
  val bb = -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc
  fun gam(x: Double): Float {
    val v = x.coerceIn(0.0, 1.0)
    return (if (v <= 0.0031308) 12.92 * v else 1.055 * v.pow(1 / 2.4) - 0.055).toFloat()
  }
  return Color(gam(r), gam(g), gam(bb))
}
