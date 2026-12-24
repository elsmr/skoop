package io.github.elsmr.skoop.player

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.tv.material3.Text

// subtitles.css: size tracks the smaller side — clamp(15px, 3.6vmin + 4px, 60px) — times
// the viewer's scale; weight 500, line-height 1.3; the box and the edge from the style.
// `screen` is that side when the overlay sits in a preview smaller than the picture. Lines stand
// 6% up, or as many steps of 5% above that as the style asks for; `raised` keeps them clear of the
// controls, whichever is higher, and `inset` clear of a panel at the right.
@Composable
fun SubtitleOverlay(
  active: List<Cue>,
  style: SubtitleStyle,
  raised: Boolean,
  modifier: Modifier = Modifier,
  screen: Dp? = null,
  inset: Dp = 0.dp,
) {
  BoxWithConstraints(modifier.fillMaxSize()) {
    val density = LocalDensity.current
    val vmin = with(density) { (screen ?: minOf(maxWidth, maxHeight)).toPx() } / 100f
    val px = (3.6f * vmin + 4f * density.density).coerceIn(15f * density.density, 60f * density.density) * style.size
    val bitmaps = active.mapNotNull { it.bitmap }
    if (bitmaps.isNotEmpty())
      Canvas(Modifier.fillMaxSize()) {
        for (b in bitmaps) {
          val k = minOf(size.width / b.screenW, size.height / b.screenH)
          val ox = (size.width - b.screenW * k) / 2
          val oy = (size.height - b.screenH * k) / 2
          val ceiling = size.height - (if (raised) CLEAR.toPx() else 0f)
          val foot = oy + (b.frames.maxOfOrNull { it.y + it.h } ?: 0) * k
          for (f in b.frames) {
            val w = f.w * k * style.size
            val h = f.h * k * style.size
            val x = ox + (f.x + f.w / 2f) * k - w / 2
            val y = oy + (f.y + f.h) * k - h
            // Only what sits at the bottom moves up; a sign translated at the top stays by it.
            val low = f.y + f.h / 2 > b.screenH / 2
            val lift = if (low) maxOf(size.height * STEP_UP * style.height, foot - ceiling) else 0f
            val free = size.width - inset.toPx()
            val left = if (inset > 0.dp) minOf(x - inset.toPx() / 2, free - w) else x
            drawImage(
              f.bitmap.asImageBitmap(),
              srcOffset = IntOffset.Zero,
              srcSize = IntSize(f.w, f.h),
              dstOffset = IntOffset(left.toInt(), (y - lift).coerceAtLeast(0f).toInt()),
              dstSize = IntSize(w.toInt(), h.toInt()),
              alpha = style.opacity,
            )
          }
        }
      }
    val lines = active.mapNotNull { it.text }
    if (lines.isNotEmpty()) {
      val low = maxHeight * (LOWEST + STEP_UP * style.height)
      // Opacity applies to the block, as `.subtitles { opacity }` does, so the
      // fill, edge and box dim together instead of compounding.
      Column(
        Modifier.align(Alignment.BottomStart)
          .fillMaxWidth()
          .padding(
            start = maxWidth * 0.05f,
            end = maxOf(inset, maxWidth * 0.05f),
            bottom = if (raised) maxOf(CLEAR, low) else low,
          )
          .alpha(style.opacity),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        lines.forEachIndexed { i, raw ->
          if (i > 0) Spacer(Modifier.height(with(density) { (px * 0.15f).toDp() }))
          StyledLine(vttToAnnotated(raw), style, px)
        }
      }
    }
  }
}

private const val LOWEST = 0.06f
private const val STEP_UP = 0.05f
// The player's controls, from the bottom of the screen to above the bar.
private val CLEAR = 104.dp

// One cue in its box, `px` high: the edge is built in passes under the fill.
@Composable
fun StyledLine(text: AnnotatedString, style: SubtitleStyle, px: Float) {
  val density = LocalDensity.current
  val base =
    TextStyle(
      fontSize = with(density) { px.toSp() },
      fontWeight = FontWeight.Medium,
      lineHeight = 1.3.em,
      textAlign = TextAlign.Center,
      color = style.color,
    )
  val bg =
    when (style.background) {
      Backdrop.Solid -> Color.Black
      Backdrop.Dim -> Color.Black.copy(alpha = 0.6f)
      Backdrop.None -> Color.Transparent
    }
  Box(
    Modifier.background(bg, RoundedCornerShape(with(density) { (px * 0.15f).toDp() }))
      .padding(horizontal = with(density) { (px * 0.3f).toDp() }, vertical = with(density) { (px * 0.05f).toDp() }),
  ) {
    // One Text draws one shadow, so the passes go in the order paint-order: stroke fill
    // gives: shadows, then the stroke, then the fill.
    // Shadow edge: text-shadow 0 0 .16em/.9, 0 .04em .1em/.85, 0 0 .4em/.6 plus a .03em/.7 stroke.
    // Outline: a .07em black stroke alone. Stroke widths double: Compose centres them on the glyph edge.
    for (shadow in edgeShadows(style.edge, px)) Text(text, style = base.copy(shadow = shadow))
    val stroke =
      when (style.edge) {
        Edge.Shadow -> px * 0.03f to Color.Black.copy(alpha = 0.7f)
        Edge.Outline -> px * 0.07f to Color.Black
        Edge.None -> null
      }
    if (stroke != null)
      Text(text, style = base.copy(color = stroke.second, drawStyle = Stroke(width = stroke.first * 2)))
    Text(text, style = base)
  }
}

private fun edgeShadows(edge: Edge, px: Float): List<Shadow> =
  if (edge != Edge.Shadow) emptyList()
  else
    listOf(
      Shadow(Color.Black.copy(alpha = 0.9f), Offset.Zero, px * 0.16f),
      Shadow(Color.Black.copy(alpha = 0.85f), Offset(0f, px * 0.04f), px * 0.1f),
      Shadow(Color.Black.copy(alpha = 0.6f), Offset.Zero, px * 0.4f),
    )

// WebVTT payload text: <i>, <b>, <u> kept as spans, other tags dropped, entities decoded.
fun vttToAnnotated(raw: String): AnnotatedString = buildAnnotatedString {
  var i = 0
  val stack = ArrayList<Pair<String, Int>>()
  val text = raw.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ")
  while (i < text.length) {
    val c = text[i]
    if (c == '<') {
      val close = text.indexOf('>', i)
      if (close < 0) {
        append(text.substring(i))
        break
      }
      val tag = text.substring(i + 1, close)
      when {
        tag.startsWith("/") -> {
          val name = tag.drop(1).trim()
          val idx = stack.indexOfLast { it.first == name }
          if (idx >= 0) {
            val start = stack[idx].second
            stack.removeAt(idx)
            spanFor(name)?.let { addStyle(it, start, length) }
          }
        }
        else -> {
          val name = tag.split(' ', '.').first()
          if (name in setOf("i", "b", "u")) stack += name to length
        }
      }
      i = close + 1
    } else {
      append(c)
      i++
    }
  }
  for ((name, start) in stack) spanFor(name)?.let { addStyle(it, start, length) }
}

private fun spanFor(tag: String): SpanStyle? =
  when (tag) {
    "i" -> SpanStyle(fontStyle = FontStyle.Italic)
    "b" -> SpanStyle(fontWeight = FontWeight.Bold)
    "u" -> SpanStyle(textDecoration = TextDecoration.Underline)
    else -> null
  }
