package io.github.elsmr.skoop.player

import android.content.SharedPreferences
import android.graphics.Bitmap
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.core.content.edit
import io.github.elsmr.skoop.R

// Kotlin port of @skoop/subtitles: the cue model, WebVTT, Blu-ray PGS as
// ffmpeg's `sup` muxer writes it, and the style presets.

data class Frame(val x: Int, val y: Int, val w: Int, val h: Int, val bitmap: Bitmap)

data class BitmapCue(val screenW: Int, val screenH: Int, val frames: List<Frame>)

data class Cue(val start: Double, val end: Double, val text: String? = null, val bitmap: BitmapCue? = null)

const val PGS = "hdmv_pgs_subtitle"

enum class Edge {
  Shadow,
  Outline,
  None,
}

enum class Backdrop {
  None,
  Dim,
  Solid,
}

data class SubtitleStyle(
  val size: Float,
  val color: Color,
  val opacity: Float,
  val edge: Edge,
  val background: Backdrop,
)

// Literal colours: the viewer's text on their picture, shared with style.ts, not the UI's palette.
// style.ts: never pure white by default, and dimmer still for an HDR picture on an
// HDR screen, where SDR white sits far above the picture's average level and glares.
val DEFAULT_SUBTITLES = SubtitleStyle(1f, Color(0xFFE6E6E6), 1f, Edge.Shadow, Backdrop.None)
val DEFAULT_SUBTITLES_HDR = SubtitleStyle(1f, Color(0xFFCFCFCF), 0.85f, Edge.Shadow, Backdrop.None)
// Presets are deltas over the range's default, so on HDR they keep its colour and opacity.
val SUBTITLE_PRESETS: List<Pair<String, (SubtitleStyle) -> SubtitleStyle>> =
  listOf(
    "default" to { it },
    "large" to { it.copy(size = 1.25f) },
    "outline" to { it.copy(edge = Edge.Outline) },
    "boxed" to { it.copy(edge = Edge.None, background = Backdrop.Dim) },
    "classic" to { it.copy(color = Color(0xFFFFE45C)) },
  )

fun presetStyle(name: String, hdr: Boolean): SubtitleStyle =
  (SUBTITLE_PRESETS.firstOrNull { it.first == name }?.second ?: { it })(
    if (hdr) DEFAULT_SUBTITLES_HDR else DEFAULT_SUBTITLES,
  )

fun presetOf(style: SubtitleStyle, hdr: Boolean): String? =
  SUBTITLE_PRESETS.firstOrNull { presetStyle(it.first, hdr) == style }?.first

// prefs.ts SUBTITLE_OPTIONS: what the style menu offers.
val SUBTITLE_SIZES = listOf(0.8f to "S", 1f to "M", 1.25f to "L", 1.5f to "XL")
val SUBTITLE_COLORS =
  listOf(Color(0xFFFFFFFF), Color(0xFFE6E6E6), Color(0xFFCFCFCF), Color(0xFFF3E5C3), Color(0xFFFFE45C))
val SUBTITLE_OPACITIES = listOf(1f, 0.9f, 0.85f, 0.75f, 0.6f, 0.5f)

// What the player's menu and Settings call each choice.
val PRESET_NAMES =
  mapOf(
    "default" to R.string.preset_default,
    "large" to R.string.preset_large,
    "outline" to R.string.outline,
    "boxed" to R.string.preset_boxed,
    "classic" to R.string.preset_classic,
  )
val COLOUR_NAMES =
  SUBTITLE_COLORS.zip(listOf(R.string.white, R.string.soft_white, R.string.grey, R.string.warm, R.string.yellow))
    .toMap()
val EDGE_NAMES = mapOf(Edge.Shadow to R.string.shadow, Edge.Outline to R.string.outline, Edge.None to R.string.none)
val BACKDROP_NAMES =
  mapOf(Backdrop.None to R.string.none, Backdrop.Dim to R.string.dim, Backdrop.Solid to R.string.solid)

// The viewer's style for each range, kept on the device as the web keeps its in
// localStorage: what looks right differs per screen. Absent keys take the default.
fun loadSubtitleStyle(prefs: SharedPreferences, hdr: Boolean): SubtitleStyle {
  val d = if (hdr) DEFAULT_SUBTITLES_HDR else DEFAULT_SUBTITLES
  val k = if (hdr) "hdr." else "sdr."
  return SubtitleStyle(
    size = prefs.getFloat(k + "size", d.size).takeIf { it > 0f && it <= 3f } ?: d.size,
    color = if (prefs.contains(k + "color")) Color(prefs.getInt(k + "color", 0)) else d.color,
    opacity = prefs.getFloat(k + "opacity", d.opacity).takeIf { it in 0.5f..1f } ?: d.opacity,
    edge = prefs.getString(k + "edge", null)?.let { n -> Edge.entries.firstOrNull { it.name == n } } ?: d.edge,
    background =
      prefs.getString(k + "background", null)?.let { n -> Backdrop.entries.firstOrNull { it.name == n } }
        ?: d.background,
  )
}

fun saveSubtitleStyle(prefs: SharedPreferences, hdr: Boolean, s: SubtitleStyle) {
  val k = if (hdr) "hdr." else "sdr."
  prefs.edit {
    putFloat(k + "size", s.size)
    putInt(k + "color", s.color.toArgb())
    putFloat(k + "opacity", s.opacity)
    putString(k + "edge", s.edge.name)
    putString(k + "background", s.background.name)
  }
}

// How this TV plays, kept beside the style: whether the credits run into the next episode,
// whether a confirmed intro is jumped without asking, and whether a track in the viewer's
// languages is on from the start.
data class Playback(val autoplay: Boolean = true, val autoSkip: Boolean = false, val subtitlesOn: Boolean = true)

fun loadPlayback(prefs: SharedPreferences) =
  Playback(
    autoplay = prefs.getBoolean("autoplay", true),
    autoSkip = prefs.getBoolean("autoSkip", false),
    subtitlesOn = prefs.getBoolean("subtitlesOn", true),
  )

fun savePlayback(prefs: SharedPreferences, p: Playback) = prefs.edit {
  putBoolean("autoplay", p.autoplay)
  putBoolean("autoSkip", p.autoSkip)
  putBoolean("subtitlesOn", p.subtitlesOn)
}

// "1:23:45", "23:45" or "90" to seconds; null when it is not a time.
fun unclock(s: String): Double? {
  val parts = s.trim().split(":")
  if (parts.size > 3 || parts.any { !it.matches(Regex("\\d+(\\.\\d+)?")) }) return null
  return parts.fold(0.0) { acc, n -> acc * 60 + n.toDouble() }
}

fun parseVtt(text: String): List<Cue> =
  text.replace("\r", "").split(Regex("\n\n+")).mapNotNull { block ->
    val lines = block.split("\n").filter { it.isNotBlank() }
    val i = lines.indexOfFirst { it.contains("-->") }
    if (i < 0) return@mapNotNull null
    val (a, b) =
      lines[i]
        .split("-->")
        .map { it.trim().split(Regex("\\s+")).first() }
        .let { (it.getOrElse(0) { "" }) to it.getOrElse(1) { "" } }
    Cue(unclock(a) ?: 0.0, unclock(b) ?: 0.0, text = lines.drop(i + 1).joinToString("\n"))
  }

private const val PDS = 0x14
private const val ODS = 0x15
private const val PCS = 0x16
private const val END = 0x80
// A cue still on screen when the window ends gets its end from the next window's clear, which this window never sees.
private const val OPEN_END = 8.0

private fun u16(b: ByteArray, o: Int) =
  ((b.getOrElse(o) { 0 }.toInt() and 0xff) shl 8) or (b.getOrElse(o + 1) { 0 }.toInt() and 0xff)

private fun u32(b: ByteArray, o: Int) = u16(b, o).toLong() * 65536 + u16(b, o + 2)

// BT.709 limited range, what Blu-ray authors against; packed ARGB.
private fun argb(y: Int, cr: Int, cb: Int, a: Int): Int {
  val l = (y - 16) * 255f / 219f
  val pr = (cr - 128) * 255f / 224f
  val pb = (cb - 128) * 255f / 224f
  fun c(v: Float) = v.toInt().coerceIn(0, 255)
  return (a.coerceIn(0, 255) shl 24) or
    (c(l + 1.5748f * pr) shl 16) or
    (c(l - 0.1873f * pb - 0.4681f * pr) shl 8) or
    c(l + 1.8556f * pb)
}

// Runs: a non-zero byte is one pixel of that colour; zero introduces a run whose second byte says
// how long (6 or 14 bits) and whether a colour follows (else transparent). Zero-zero ends the line.
private fun decode(rle: ByteArray, w: Int, h: Int, palette: IntArray): Bitmap {
  val px = IntArray(w * h)
  var i = 0
  var x = 0
  var y = 0
  while (i < rle.size && y < h) {
    val b = rle[i++].toInt() and 0xff
    var color = b
    var len = 1
    if (b == 0) {
      val f = rle.getOrElse(i++) { 0 }.toInt() and 0xff
      if (f == 0) {
        x = 0
        y++
        continue
      }
      val long = f and 0x40 != 0
      val coloured = f and 0x80 != 0
      len = if (long) ((f and 0x3f) shl 8) or (rle.getOrElse(i) { 0 }.toInt() and 0xff) else f and 0x3f
      color = if (coloured) rle.getOrElse(i + (if (long) 1 else 0)) { 0 }.toInt() and 0xff else 0
      i += (if (long) 1 else 0) + (if (coloured) 1 else 0)
    }
    var k = 0
    while (k < len && x < w) {
      px[y * w + x] = palette[color]
      k++
      x++
    }
  }
  return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
}

private class Obj(val w: Int, val h: Int, val rle: MutableList<ByteArray>)

private class Set(
  val start: Double,
  val screenW: Int,
  val screenH: Int,
  val palette: Int,
  val objs: List<Triple<Int, Int, Int>>,
)

fun parseSup(bytes: ByteArray): List<Cue> {
  val palettes = HashMap<Int, IntArray>()
  val objects = HashMap<Int, Obj>()
  val cues = ArrayList<Cue>()
  var set: Set? = null
  var openIndex = -1
  var i = 0
  while (i + 13 <= bytes.size && bytes[i] == 0x50.toByte() && bytes[i + 1] == 0x47.toByte()) {
    val pts = u32(bytes, i + 2) / 90000.0
    val type = bytes[i + 10].toInt() and 0xff
    val size = u16(bytes, i + 11)
    val s = bytes.copyOfRange(i + 13, minOf(bytes.size, i + 13 + size))
    i += 13 + size
    when (type) {
      PCS -> {
        if (openIndex >= 0) cues[openIndex] = cues[openIndex].copy(end = pts)
        openIndex = -1
        val objs = ArrayList<Triple<Int, Int, Int>>()
        var o = 11
        var n = s.getOrElse(10) { 0 }.toInt() and 0xff
        while (n > 0) {
          objs += Triple(u16(s, o), u16(s, o + 4), u16(s, o + 6))
          o += if ((s.getOrElse(o + 3) { 0 }.toInt() and 0x80) != 0) 16 else 8
          n--
        }
        set = Set(pts, u16(s, 0), u16(s, 2), s.getOrElse(9) { 0 }.toInt() and 0xff, objs)
      }
      PDS -> {
        val id = s.getOrElse(0) { 0 }.toInt() and 0xff
        val palette = palettes.getOrPut(id) { IntArray(256) }
        var o = 2
        while (o + 5 <= s.size) {
          palette[s[o].toInt() and 0xff] =
            argb(
              s[o + 1].toInt() and 0xff,
              s[o + 2].toInt() and 0xff,
              s[o + 3].toInt() and 0xff,
              s[o + 4].toInt() and 0xff,
            )
          o += 5
        }
      }
      ODS -> {
        val id = u16(s, 0)
        if ((s.getOrElse(3) { 0 }.toInt() and 0x80) != 0)
          objects[id] = Obj(u16(s, 7), u16(s, 9), mutableListOf(s.copyOfRange(11, s.size)))
        else objects[id]?.rle?.add(s.copyOfRange(4, s.size))
      }
      END -> {
        val cur = set
        if (cur != null && cur.objs.isNotEmpty()) {
          val palette = palettes[cur.palette] ?: IntArray(256)
          val frames =
            cur.objs.mapNotNull { (id, x, y) ->
              val obj = objects[id] ?: return@mapNotNull null
              val rle = if (obj.rle.size == 1) obj.rle[0] else obj.rle.fold(ByteArray(0)) { acc, part -> acc + part }
              Frame(x, y, obj.w, obj.h, decode(rle, obj.w, obj.h, palette))
            }
          cues += Cue(cur.start, cur.start + OPEN_END, bitmap = BitmapCue(cur.screenW, cur.screenH, frames))
          openIndex = cues.lastIndex
          set = null
        }
      }
    }
  }
  return cues
}
