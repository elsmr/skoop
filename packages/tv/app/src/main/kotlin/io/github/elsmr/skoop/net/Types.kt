package io.github.elsmr.skoop.net

import io.github.elsmr.skoop.wire.AddRequest
import io.github.elsmr.skoop.wire.AddResult
import io.github.elsmr.skoop.wire.CardTitle
import io.github.elsmr.skoop.wire.DownloadRow
import io.github.elsmr.skoop.wire.Follow
import io.github.elsmr.skoop.wire.ItemDetail
import io.github.elsmr.skoop.wire.LibraryRow
import io.github.elsmr.skoop.wire.SearchHit
import io.github.elsmr.skoop.wire.Season
import io.github.elsmr.skoop.wire.Snapshot
import io.github.elsmr.skoop.wire.WatchState
import io.github.elsmr.skoop.wire.WatchView
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

// What the app works out from the daemon's shapes (wire/Wire.kt, generated from @skoop/contract).

val LibraryRow.title: String
  get() = item?.title ?: folder.substringBefore(" [imdbid-").replace(Regex(" \\(\\d{4}\\)$"), "")

val LibraryRow.year: Int?
  get() = item?.year ?: Regex("\\((\\d{4})\\)").find(folder)?.groupValues?.get(1)?.toInt()

// Files probed and on disk; a folder alone is not playable.
val LibraryRow.onDisk: Boolean
  get() = (media?.files ?: 0) > 0

// format.ts years(): "2019" for a movie, "2019–" while a show continues, "2019–2023" once ended.
fun years(kind: String, from: Int, status: String?, latestAired: String?): String {
  if (kind != "series") return "$from"
  if (status == "continuing") return "$from–"
  val end = latestAired?.take(4)?.toIntOrNull()
  return if (status == "ended" && end != null && end != from) "$from–$end" else "$from"
}

// model.ts sortKey: a leading article does not decide the shelf order.
val LibraryRow.sortKey: String
  get() = title.replace(Regex("^(the|a|an)\\s+", RegexOption.IGNORE_CASE), "").lowercase()

fun WatchState.partway(imdbId: String, key: String?): WatchView? = rows.firstOrNull {
  it.imdbId == imdbId && it.key == key && !it.watched && it.position > 0
}

fun language(code: String): String =
  java.util.Locale.forLanguageTag(code.take(3).let { if (it.length == 3) it else code })
    .getDisplayLanguage(java.util.Locale.ENGLISH)
    .ifEmpty { code }

// Tracks are tagged en, eng or en-US; the device says en-US. All compare as ISO 639-2.
fun iso3(code: String): String =
  runCatching { java.util.Locale.forLanguageTag(code).isO3Language }.getOrNull()?.ifEmpty { null } ?: code.lowercase()

// The file a title's card opens: a movie, or the show's next episode (else its first on disk).
fun targetKey(t: LibraryRow, watch: WatchState?): String? =
  if (!t.onDisk) null else if (t.kind == "movie") "movie" else watch?.next?.get(t.imdbId) ?: t.episodes?.firstOwned

// Episode keys in the order to watch them, specials last, as the daemon has them (core byAiring).
val byAiring: Comparator<String> = compareBy({ it.startsWith("S00") }, { it })

// The episode on disk to play after `key`, whatever is missing between.
fun nextAfter(keys: List<String>, key: String): String? =
  keys.filter { it != "movie" && byAiring.compare(it, key) > 0 }.minWithOrNull(byAiring)

// A title's seasons as they are listed: the specials after the rest.
fun specialsLast(seasons: List<Season>): List<Season> = seasons.sortedBy { it.season == 0 }

fun continueWatching(rows: List<LibraryRow>, watch: WatchState?): List<LibraryRow> {
  val byId = rows.associateBy { it.imdbId }
  return watch?.resume.orEmpty().mapNotNull { byId[it] }
}

// programme.ts newEpisode: a followed show on disk with an episode out this week that the person has
// not finished, unless they took it off Continue watching after it aired.
fun newEpisodes(rows: List<LibraryRow>, watch: WatchState, follows: List<Follow>, now: Instant): List<LibraryRow> {
  val followed = follows.filter { it.state != "done" }.map { it.imdbId }.toSet()
  return rows.filter { t ->
    val aired =
      t.episodes
        ?.latestAired
        ?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        ?.atStartOfDay(ZoneOffset.UTC)
        ?.toInstant()
    val hidden = watch.hidden[t.imdbId]?.let { runCatching { Instant.parse(it) }.getOrNull() }
    t.kind == "series" &&
      t.onDisk &&
      t.imdbId in followed &&
      aired != null &&
      aired > now.minus(Duration.ofDays(7)) &&
      (hidden == null || hidden <= aired) &&
      // Something watched and nothing offered next: all of it on disk is seen.
      (watch.next[t.imdbId] != null || watch.rows.none { it.imdbId == t.imdbId && it.watched })
  }
}

// A catalogue title drawn as a library card. No folder and no media: nothing reads it as on disk.
fun SearchHit.asRow() =
  LibraryRow(
    imdbId,
    kind,
    folder = "",
    item = CardTitle(imdbId, kind, title, year, poster, thumb, backdrop, runtimeMin, status, ratings, genres, language),
  )

// Titles known only from a download: nothing of them is in the library until the first file lands.
fun incoming(rows: List<LibraryRow>, downloads: List<DownloadRow>): List<LibraryRow> {
  val here = rows.map { it.imdbId }.toSet()
  return downloads
    .filter { it.state == "downloading" && it.imdbId !in here }
    .distinctBy { it.imdbId }
    .map {
      val kind = it.item?.kind ?: if (it.episodeKey == null) "movie" else "series"
      LibraryRow(it.imdbId, kind, folder = "", item = it.item)
    }
}

// ---- adding (web title/play.tsx, title/actions.ts) ---------------------------

// Play now: the movie, else a series' first aired episode not on disk. That
// episode is asked for; the daemon fetches its season's pack instead when it
// would anyway, and the player reads the episode's pieces first.
fun playNow(d: ItemDetail, today: String): Pair<AddRequest, String> {
  val id = d.item.imdbId
  if (d.item.kind == "movie") return AddRequest(id, stream = true) to "movie"
  val episodes = d.seasons.filter { it.season > 0 }.flatMap { it.episodes }
  val e = episodes.firstOrNull { !it.owned && it.aired != null && it.aired <= today } ?: episodes.firstOrNull()
  val season = e?.season ?: 1
  return AddRequest(id, seasons = listOf(season), episode = e?.episode ?: 1, stream = true) to
    (e?.key ?: "S%02dE01".format(season))
}

// Whether a download of the title brings the file `key` names: the movie, the episode, or a pack of its season or show.
fun brings(imdbId: String, episodeKey: String?, id: String, key: String) =
  imdbId == id && (episodeKey == null || episodeKey == key || key.startsWith("${episodeKey}E"))

// Where Play now's file comes from: a download it added (the daemon streams only to a client that
// plays in flight), else one already under way. `client` is set when that one will not play until done.
data class PlayNowSource(val streams: Boolean, val client: String)

fun playNowSource(r: AddResult, snap: Snapshot?, id: String, key: String): PlayNowSource? =
  r.downloads.firstOrNull { brings(it.imdbId, it.episodeKey, id, key) }?.let { PlayNowSource(true, it.client) }
    ?: snap
      ?.downloads
      ?.firstOrNull { it.state == "downloading" && brings(it.imdbId, it.episodeKey, id, key) }
      ?.let { PlayNowSource(it.stream == true, it.client) }

enum class Primary {
  Play,
  Downloading,
  PlayNow,
  Add,
}

enum class Secondary {
  Follow,
  Following,
  Add,
}

// actions.ts heroActions, the buttons only: one red button that says what happens (play what is
// here, else wait for it, else play it while it downloads, else fetch it), and one beside it.
// The rarer ways stay in the ⋯ menu. The web's "notify" is left out: it wants a not-out movie
// with no follow, and only a follow says a movie is not out.
fun heroActions(
  kind: String,
  owned: Boolean,
  playable: Boolean,
  active: Boolean,
  // Aired episodes neither on disk nor on their way.
  missing: Int,
  notOut: Boolean,
  streams: Boolean,
  follow: String?,
  canAdd: Boolean,
): Pair<Primary?, Secondary?> {
  val grab = canAdd && ((kind == "movie" && !owned && !notOut) || (kind == "series" && missing > 0))
  val playsNow = grab && streams && !playable && !active
  val primary =
    when {
      playable -> Primary.Play
      active -> Primary.Downloading
      playsNow -> Primary.PlayNow
      grab -> Primary.Add
      else -> null
    }
  val secondary =
    when {
      kind == "series" && canAdd -> if (follow == "active") Secondary.Following else Secondary.Follow
      kind == "movie" && playsNow -> Secondary.Add
      else -> null
    }
  return primary to secondary
}

// format.ts runtime: "1h 48m", "48m", "2h".
fun runtime(min: Int?): String? = min?.let {
  if (it < 60) "${it}m" else if (it % 60 == 0) "${it / 60}h" else "${it / 60}h ${it % 60}m"
}

// What is left of a file stopped partway, in whole minutes.
fun WatchView.left(): String? = duration?.let { runtime(((it - position) / 60).toInt().coerceAtLeast(1)) }

// ---- the wall's view of the library (model.ts view / progress) ---------------

enum class Sort {
  Title,
  Year,
  Added,
  Imdb,
  Rt,
}

// The state of a title's files that shows on its card: a download in flight,
// or files still waiting on their keyframe index (or that failed to get it).
sealed interface Progress {
  data class Download(val ratio: Double, val count: Int) : Progress

  data class Indexing(val ratio: Double?, val count: Int) : Progress

  data object IndexingFailed : Progress
}

fun progressOf(t: LibraryRow, snap: Snapshot?): Progress? {
  if (snap == null) return null
  val dl = snap.downloads.filter { it.imdbId == t.imdbId && it.state == "downloading" }
  if (dl.isNotEmpty()) return Progress.Download(dl.sumOf { it.torrent?.progress ?: 0.0 } / dl.size, dl.size)
  val ix = snap.indexing.filter { it.imdbId == t.imdbId }
  val pending = ix.filter { it.state == "pending" }
  if (pending.isNotEmpty()) {
    val running = pending.mapNotNull { it.ratio }
    return Progress.Indexing(if (running.isEmpty()) null else running.average(), pending.size)
  }
  return if (ix.any { it.state == "failed" }) Progress.IndexingFailed else null
}

// Nothing of the title watched yet, by this person.
fun unwatched(t: LibraryRow, watch: WatchState?): Boolean =
  watch?.rows?.none { it.imdbId == t.imdbId && (it.watched || it.position > 0) } ?: true

data class Quick(val unwatched: Boolean = false, val uhd: Boolean = false, val hdr: Boolean = false)

fun view(
  rows: List<LibraryRow>,
  tab: String,
  q: String,
  sort: Sort,
  quick: Quick,
  watch: WatchState?,
): List<LibraryRow> {
  val needle = q.trim().lowercase()
  val kept = rows.filter { t ->
    (tab == "all" || t.kind == tab) &&
      (needle.isEmpty() || t.title.lowercase().contains(needle)) &&
      (!quick.unwatched || unwatched(t, watch)) &&
      (!quick.uhd || t.media?.resolution == "2160p") &&
      (!quick.hdr || t.media?.hdr == true)
  }
  val byTitle = compareBy<LibraryRow> { it.sortKey }
  return when (sort) {
    Sort.Title -> kept.sortedWith(byTitle)
    Sort.Year -> kept.sortedWith(compareByDescending<LibraryRow> { it.year ?: 0 }.then(byTitle))
    Sort.Added -> kept.sortedWith(compareByDescending<LibraryRow> { it.addedAt ?: "" }.then(byTitle))
    Sort.Imdb -> kept.sortedWith(compareByDescending<LibraryRow> { it.item?.ratings?.imdb ?: -1.0 }.then(byTitle))
    Sort.Rt ->
      kept.sortedWith(compareByDescending<LibraryRow> { it.item?.ratings?.rottenTomatoes ?: -1.0 }.then(byTitle))
  }
}
