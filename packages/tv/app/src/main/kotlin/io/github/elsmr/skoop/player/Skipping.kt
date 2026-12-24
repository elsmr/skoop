package io.github.elsmr.skoop.player

import io.github.elsmr.skoop.wire.Skip
import kotlin.math.abs
import kotlin.math.roundToInt

// The player's arithmetic, free of Android so `./gradlew :app:checkPlayer` runs it on the JVM.

fun clock(seconds: Double): String {
  val s = seconds.toInt()
  val h = s / 3600
  val m = s % 3600 / 60
  val sec = s % 60
  return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}

const val SKIP_STEP = 10.0
// A skip settles this long after its last press.
const val SKIP_REST_MS = 750L
// A held key repeats every 50 ms; the pill is read at half that pace.
const val SKIP_REPEAT_MS = 110L

fun skipStep(heldMs: Long) = if (heldMs > 3_000) 60.0 else if (heldMs > 1_400) 30.0 else SKIP_STEP

// A skip under way: where it began, and the total its presses add up to.
data class Skipping(
  val origin: Double,
  val total: Double = 0.0,
  val dir: Int = 1,
  val presses: Int = 0,
  val stuck: Boolean = false,
) {
  val at
    get() = origin + total

  val seconds
    get() = total.roundToInt()

  // Seconds while they read at a glance, a clock once they do not.
  val label
    get() =
      (if (seconds > 0) "+" else if (seconds < 0) "\u2212" else "") +
        abs(seconds).let { if (it < 100) "${it}s" else clock(it.toDouble()) }

  // `end` is the end of the film, or how far it has downloaded.
  fun press(by: Double, end: Double): Skipping {
    val to = (at + by).coerceIn(0.0, maxOf(end, origin))
    return copy(total = to - origin, dir = if (by < 0) -1 else 1, presses = presses + 1, stuck = to == at)
  }
}

// The stretches the progress bar is cut into: an intro and the credits stand apart from the rest.
fun stretches(skips: List<Skip>, duration: Double): List<Pair<Double, Double>> =
  (skips.flatMap { listOfNotNull(it.start, it.end) }.filter { it > 0 && it < duration } + 0.0 + duration)
    .distinct()
    .sorted()
    .zipWithNext()

// How many seconds of a file still downloading can be played: its HLS playlist lists the segments
// whose bytes are here and ends once all are, which is null.
fun downloadFront(playlist: String): Double? =
  if ("#EXT-X-ENDLIST" in playlist) null
  else Regex("#EXTINF:([\\d.]+)").findAll(playlist).sumOf { it.groupValues[1].toDouble() }

// One step along `values`; from a stored value that is not among them, the neighbour on that side.
fun step(values: List<Float>, value: Float, dir: Int): Float =
  (if (dir > 0) values.firstOrNull { it > value } else values.lastOrNull { it < value }) ?: value
