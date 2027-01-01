package io.github.elsmr.skoop.player

import io.github.elsmr.skoop.net.Outcome
import io.github.elsmr.skoop.net.incoming
import io.github.elsmr.skoop.net.landed
import io.github.elsmr.skoop.net.newEpisodes
import io.github.elsmr.skoop.net.nextAfter
import io.github.elsmr.skoop.net.runtime
import io.github.elsmr.skoop.net.years
import io.github.elsmr.skoop.wire.DownloadRow
import io.github.elsmr.skoop.wire.DownloadRowRelease
import io.github.elsmr.skoop.wire.EpisodeStats
import io.github.elsmr.skoop.wire.Follow
import io.github.elsmr.skoop.wire.LibraryRow
import io.github.elsmr.skoop.wire.MediaSummary
import io.github.elsmr.skoop.wire.Quality
import io.github.elsmr.skoop.wire.Skip
import io.github.elsmr.skoop.wire.SubsSummary
import io.github.elsmr.skoop.wire.WatchState
import io.github.elsmr.skoop.wire.WatchView
import java.time.Instant
import okhttp3.HttpUrl.Companion.toHttpUrl

private fun <T> same(what: String, got: T, want: T) = check(got == want) { "$what: got $got, want $want" }

private fun show(latestAired: String) =
  LibraryRow(
    "tt1",
    "series",
    folder = "A Show",
    media =
      MediaSummary(
        1,
        1.0,
        1.0,
        hdr = false,
        dv = false,
        video = emptyList(),
        audio = emptyList(),
        dolby = false,
        subs = "ok",
      ),
    episodes = EpisodeStats(aired = 1, owned = 1, seasons = 1, latestAired = latestAired),
  )

private fun follow(state: String) =
  Follow(1.0, "tt1", scope = "new", state = state, skip = emptyList(), nextAt = "", createdAt = "", updatedAt = "")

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

  fun land(asked: String, answered: String) = landed("$asked/health".toHttpUrl(), answered.toHttpUrl())
  val https = Outcome.Ok("https://skoop.example")
  same("a server is kept as asked", land("https://skoop.example", "https://skoop.example/health"), https)
  same("http goes on to https", land("http://skoop.example", "https://skoop.example/health"), https)
  same(
    "and to another port or path",
    land("http://10.0.0.2", "http://10.0.0.2:5700/skoop/health"),
    Outcome.Ok("http://10.0.0.2:5700/skoop"),
  )
  same("not back to http", land("https://skoop.example", "http://skoop.example/health") is Outcome.Err, true)
  same("nor to another host", land("http://skoop.example", "https://login.example/health") is Outcome.Err, true)

  same("lengths", listOf(45, 60, 95).map(::runtime), listOf("45m", "1h", "1h 35m"))
  same("a show that goes on", years("series", 2021, "continuing", "2026-01-01"), "2021–")
  same("a show that ended", years("series", 2008, "ended", "2013-09-29"), "2008–2013")

  val now = Instant.parse("2026-12-30T20:00:00Z")
  val seen = WatchView("tt1", "S01E01", 0.0, watched = true, updatedAt = "2026-12-29T20:00:00Z")
  val none = WatchState(emptyList(), emptyMap(), emptyMap(), emptyList())
  fun fresh(aired: String, state: String = "active", watch: WatchState = none) =
    newEpisodes(listOf(show(aired)), watch, listOf(follow(state)), now).size
  same("a followed show with an episode this week", fresh("2026-12-28"), 1)
  same("not one from before that", fresh("2026-12-20"), 0)
  same("nor of a show no longer followed", fresh("2026-12-28", "done"), 0)
  same("nor once all of it is watched", fresh("2026-12-28", watch = none.copy(rows = listOf(seen))), 0)
  same(
    "hidden since it aired",
    fresh("2026-12-28", watch = none.copy(hidden = mapOf("tt1" to "2026-12-29T08:00:00Z"))),
    0,
  )
  same(
    "hidden before it aired",
    fresh("2026-12-28", watch = none.copy(hidden = mapOf("tt1" to "2026-12-27T08:00:00Z"))),
    1,
  )

  fun download(id: String, key: String?, state: String = "downloading") =
    DownloadRow(
      id = 1.0,
      imdbId = id,
      episodeKey = key,
      state = state,
      release = DownloadRowRelease("", ""),
      client = "",
      clientId = "",
      paths = emptyList(),
      progressBytes = 0.0,
      createdAt = "",
      updatedAt = "",
      quality = Quality(hdr = ""),
      subs = SubsSummary(0.0, 0.0, 0.0),
    )
  val queue = listOf(download("tt1", "S01"), download("tt2", "S01"), download("tt2", "S02"), download("tt3", null))
  same(
    "a download not in the library yet is a title, once",
    incoming(listOf(show("2026-12-28")), queue + download("tt4", null, "failed")).map { it.imdbId to it.kind },
    listOf("tt2" to "series", "tt3" to "movie"),
  )
  println("player: ok")
}
