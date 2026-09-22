package io.github.elsmr.skoop.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import kotlin.math.pow

// logo.svg: the scoop, tilted 12°, its trail at 35% behind it, the closed
// eyes cut out of the body alone so the trail shows through them. Same paths
// as ic_foreground.xml. Each part draws in its own layer: the trail so fill
// and stroke share one opacity, the body so the eyes can be cleared out of it
// (a Canvas has no mask).
private const val SCOOP = "M18 12Q15 32 18 52Q36 46 52 34Q54 32 52 30Q36 18 18 12Z"

private fun eye(cx: Float) =
  "M${cx - 4.7f} 30C${cx - 4.7f} 27.404 ${cx - 2.596f} 25.3 $cx 25.3C${cx + 2.596f} 25.3 ${cx + 4.7f} 27.404 ${cx + 4.7f} 30" +
    "C${cx + 4.7f} 31.6 ${cx + 2.3f} 31.6 ${cx + 2.3f} 30C${cx + 2.3f} 28.73 ${cx + 1.27f} 27.7 $cx 27.7" +
    "C${cx - 1.27f} 27.7 ${cx - 2.3f} 28.73 ${cx - 2.3f} 30C${cx - 2.3f} 31.6 ${cx - 4.7f} 31.6 ${cx - 4.7f} 30Z"

@Composable
fun Logo(size: Dp, modifier: Modifier = Modifier, color: Color = Color(0xFFBA0329)) {
  val scoop = remember { PathParser().parsePathString(SCOOP).toPath() }
  val eyes = remember {
    PathParser().parsePathString(eye(24f) + eye(36f)).toPath().apply { fillType = PathFillType.NonZero }
  }
  val trail = remember { Paint().apply { alpha = 0.35f } }
  val body = remember { Paint() }
  Canvas(modifier.size(size)) {
    scale(this.size.width / 64f, Offset.Zero) {
      rotate(-12f, Offset(32f, 32f)) {
        val canvas = drawContext.canvas
        // In the tilted 64-unit frame; the clip trims it, so oversize is free.
        val bounds = Rect(-32f, -32f, 96f, 96f)
        canvas.saveLayer(bounds, trail)
        translate(left = -8f) {
          drawPath(scoop, color)
          drawPath(scoop, color, style = Stroke(width = 10f, join = StrokeJoin.Round))
        }
        canvas.restore()
        canvas.saveLayer(bounds, body)
        drawPath(scoop, color)
        drawPath(scoop, color, style = Stroke(width = 10f, join = StrokeJoin.Round))
        drawPath(eyes, Color.Black, blendMode = BlendMode.Clear)
        canvas.restore()
      }
    }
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
  val a = c * Math.cos(hr)
  val b = c * Math.sin(hr)
  val l1 = l + 0.3963377774 * a + 0.2158037573 * b
  val m1 = l - 0.1055613458 * a - 0.0638541728 * b
  val s1 = l - 0.0894841775 * a - 1.2914855480 * b
  val lc = l1.pow(3)
  val mc = m1.pow(3)
  val sc = s1.pow(3)
  val r = 4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc
  val g = -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc
  val bb = -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc
  fun gam(x: Double): Float {
    val v = x.coerceIn(0.0, 1.0)
    return (if (v <= 0.0031308) 12.92 * v else 1.055 * v.pow(1 / 2.4) - 0.055).toFloat()
  }
  return Color(gam(r), gam(g), gam(bb))
}
