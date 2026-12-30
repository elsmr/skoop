package io.github.elsmr.skoop.player

import io.github.elsmr.skoop.net.nextAfter
import io.github.elsmr.skoop.wire.Skip

private fun <T> same(what: String, got: T, want: T) = check(got == want) { "$what: got $got, want $want" }

fun main() {
  val s = Skipping(100.0)
  same("a press adds a step", s.press(10.0, 1000.0).label, "+10s")
  same("the other way subtracts", s.press(30.0, 1000.0).press(-10.0, 1000.0).label, "+20s")
  same("back past the origin", s.press(10.0, 1000.0).press(-10.0, 1000.0).press(-10.0, 1000.0).label, "\u221210s")
  same("back at the origin is no total", s.press(10.0, 1000.0).press(-10.0, 1000.0).seconds, 0)
  same("a clock from 100 s up", s.press(90.0, 1000.0).label to s.press(130.0, 1000.0).label, "+90s" to "+2:10")
  same("stops at the start", s.press(-300.0, 1000.0).at, 0.0)
  same("stops at the front", s.press(300.0, 250.0).let { it.at to it.stuck }, 250.0 to false)
  same("and is stuck there", s.press(300.0, 250.0).press(10.0, 250.0).stuck, true)
  same("a front behind the origin holds it", s.press(10.0, 50.0).at, 100.0)

  same("a hold grows its step", listOf(0L, 1_400L, 1_401L, 3_001L).map(::skipStep), listOf(10.0, 10.0, 30.0, 60.0))

  val sizes = listOf(0.8f, 1f, 1.25f)
  same("steps along the list", step(sizes, 1f, 1) to step(sizes, 1f, -1), 1.25f to 0.8f)
  same("an unlisted value steps to its neighbour", step(sizes, 1.1f, 1) to step(sizes, 1.1f, -1), 1.25f to 1f)
  same("the ends hold", step(sizes, 1.25f, 1) to step(sizes, 0.8f, -1), 1.25f to 0.8f)

  val skips = listOf(Skip("intro", 60.0, 120.0, "chapter", true), Skip("credits", 900.0, null, "chapter", true))
  same(
    "the bar is cut at the intro and the credits",
    stretches(skips, 1000.0),
    listOf(0.0 to 60.0, 60.0 to 120.0, 120.0 to 900.0, 900.0 to 1000.0),
  )
  same("a film without either is one stretch", stretches(emptyList(), 1000.0), listOf(0.0 to 1000.0))

  val growing = "#EXTM3U\n#EXTINF:6.000,\n0.m4s\n#EXTINF:5.500,\n1.m4s\n"
  same("the front is what the playlist lists", downloadFront(growing), 11.5)
  same("a playlist that ends has none", downloadFront("$growing#EXT-X-ENDLIST\n"), null)

  val keys = listOf("S00E01", "S00E02", "S02E01", "S01E01", "S01E03", "movie")
  same("next skips what is missing", nextAfter(keys, "S01E01"), "S01E03")
  same("next goes on to the next season", nextAfter(keys, "S01E03"), "S02E01")
  same("the specials follow the last regular episode", nextAfter(keys, "S02E01"), "S00E01")
  same("the last special ends it", nextAfter(keys, "S00E02"), null)
  println("player: ok")
}
