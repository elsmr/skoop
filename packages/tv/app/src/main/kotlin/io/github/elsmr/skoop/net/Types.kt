package io.github.elsmr.skoop.net

import kotlinx.serialization.Serializable

// Mirrors of @skoop/api's wire types, the fields this app reads. Unknown keys are ignored.

@Serializable data class Ratings(val imdb: Double? = null, val rottenTomatoes: Double? = null, val tmdb: Double? = null)

@Serializable
data class MediaItem(
  val imdbId: String,
  val kind: String,
  val title: String,
  val year: Int? = null,
  val runtimeMin: Int? = null,
  val overview: String? = null,
  val tagline: String? = null,
  val poster: String? = null,
  // The landscape art: the full backdrop, and at 800×450 the titled art when a
  // provider had one, else a cut of the backdrop.
  val backdrop: String? = null,
  val thumb: String? = null,
  val genres: List<String>? = null,
  val cast: List<String>? = null,
  val ratings: Ratings? = null,
  val status: String? = null,
)

@Serializable
data class MediaSummary(
  val files: Int,
  val resolution: String? = null,
  val hdr: Boolean = false,
  val dv: Boolean = false,
  val video: List<String> = emptyList(),
  val audio: List<String> = emptyList(),
  val dolby: Boolean = false,
)

@Serializable
data class EpisodeStats(
  val aired: Int,
  val owned: Int,
  val seasons: Int,
  val latestAired: String? = null,
  val firstOwned: String? = null,
)

// GET /api/me/prefs: the person's choices, kept on the daemon so every screen agrees.
@Serializable
data class UserPrefs(
  val languages: List<String>? = null,
  val audio: List<String>? = null,
  val sdh: Boolean? = null,
  val ratings: List<String>? = null,
)

// The parts of the daemon's snapshot the app reads: what is downloading, what is not yet
// playable, and whether the daemon fetches SDH subtitles for those who never said.
@Serializable data class Torrent(val progress: Double = 0.0, val rateDown: Double? = null)

@Serializable
data class DownloadRow(
  val imdbId: String,
  val episodeKey: String? = null,
  val state: String,
  val torrent: Torrent? = null,
)

@Serializable
data class Indexing(
  val imdbId: String,
  val episodeKey: String? = null,
  val state: String,
  val ratio: Double? = null,
  val error: String? = null,
)

@Serializable
data class Snapshot(
  val downloads: List<DownloadRow> = emptyList(),
  val indexing: List<Indexing> = emptyList(),
  val sdh: Boolean = false,
)

@Serializable
data class LibraryRow(
  val imdbId: String,
  val kind: String,
  val folder: String,
  val addedAt: String? = null,
  val item: MediaItem? = null,
  val media: MediaSummary? = null,
  val episodes: EpisodeStats? = null,
) {
  val title: String
    get() = item?.title ?: folder.substringBefore(" [imdbid-").replace(Regex(" \\(\\d{4}\\)$"), "")

  val year: Int?
    get() = item?.year ?: Regex("\\((\\d{4})\\)").find(folder)?.groupValues?.get(1)?.toInt()

  // Files probed and on disk; a folder alone is not playable.
  val onDisk: Boolean
    get() = (media?.files ?: 0) > 0

  // model.ts years(): "2019" for a movie, "2019–" while a show continues, "2019–2023" once ended.
  val years: String?
    get() {
      val from = year ?: return null
      if (kind != "series") return from.toString()
      if (item?.status == "continuing") return "$from–"
      val end = episodes?.latestAired?.take(4)?.toIntOrNull()
      return if (item?.status == "ended" && end != null && end != from) "$from–$end" else from.toString()
    }

  // model.ts sortKey: a leading article does not decide the shelf order.
  val sortKey: String
    get() = title.replace(Regex("^(the|a|an)\\s+", RegexOption.IGNORE_CASE), "").lowercase()
}

// What the TV says about itself when it asks to sign in; the web shows it to whoever approves.
@Serializable data class Device(val id: String, val name: String, val model: String? = null)

@Serializable
data class Episode(
  val season: Int,
  val episode: Int,
  val key: String,
  val owned: Boolean,
  val active: Boolean,
  val title: String? = null,
  val aired: String? = null,
  val runtimeMin: Int? = null,
  val still: String? = null,
  val overview: String? = null,
)

@Serializable data class Season(val season: Int, val episodes: List<Episode>)

@Serializable data class ItemDetail(val item: MediaItem, val owned: Boolean, val seasons: List<Season>)

@Serializable
data class Stream(
  val index: Int,
  val type: String,
  val codec: String,
  val width: Int? = null,
  val height: Int? = null,
  val hdr: String? = null,
  val channels: Int? = null,
  val lang: String? = null,
  val title: String? = null,
  val default: Boolean,
  val forced: Boolean,
)

@Serializable
// `manual` is a viewer's nudge on top of the measured offset, kept with the file (PUT …/subs/:id/offset).
data class Timing(val offset: Double, val rate: Double, val manual: Double? = null)

@Serializable
data class SubtitleTrack(
  val id: String,
  val source: String,
  val codec: String,
  val lang: String? = null,
  val title: String? = null,
  val forced: Boolean,
  val sdh: Boolean,
  val timing: Timing? = null,
)

fun language(code: String): String =
  java.util.Locale.forLanguageTag(code.take(3).let { if (it.length == 3) it else code })
    .getDisplayLanguage(java.util.Locale.ENGLISH)
    .ifEmpty { code }

// Tracks are tagged en, eng or en-US; the device says en-US. All compare as ISO 639-2.
fun iso3(code: String): String =
  runCatching { java.util.Locale.forLanguageTag(code).isO3Language }.getOrNull()?.ifEmpty { null } ?: code.lowercase()

@Serializable data class Skip(val kind: String, val start: Double, val end: Double? = null, val confirmed: Boolean)

@Serializable data class Trickplay(val interval: Double, val cols: Int, val rows: Int)

@Serializable
data class MediaFile(
  val key: String,
  val name: String,
  val container: String,
  val size: Long,
  val duration: Double? = null,
  val probed: Boolean,
  val indexed: Boolean,
  val offset: Double? = null,
  val video: Stream? = null,
  val audio: List<Stream> = emptyList(),
  val subtitles: List<SubtitleTrack> = emptyList(),
  val trickplay: Trickplay? = null,
  val skips: List<Skip> = emptyList(),
)

@Serializable
data class WatchView(
  val imdbId: String,
  val key: String,
  val position: Double,
  val duration: Double? = null,
  val watched: Boolean,
  val updatedAt: String,
)

@Serializable
data class WatchState(
  val rows: List<WatchView> = emptyList(),
  val next: Map<String, String> = emptyMap(),
  val hidden: Map<String, String> = emptyMap(),
) {
  fun partway(imdbId: String, key: String?): WatchView? = rows.firstOrNull {
    it.imdbId == imdbId && it.key == key && !it.watched && it.position > 0
  }
}

// The file a title's card opens: a movie, or the show's next episode (else its first on disk).
fun targetKey(t: LibraryRow, watch: WatchState?): String? =
  if (!t.onDisk) null else if (t.kind == "movie") "movie" else watch?.next?.get(t.imdbId) ?: t.episodes?.firstOwned

// Titles with something to pick up, most recently touched first (model.ts continueWatching).
fun continueWatching(rows: List<LibraryRow>, watch: WatchState?): List<LibraryRow> {
  if (watch == null) return emptyList()
  return rows
    .filter { it.onDisk }
    .mapNotNull { t ->
      val touched =
        if (t.kind == "movie") watch.partway(t.imdbId, "movie")
        else if (watch.next[t.imdbId] == null) null
        else watch.rows.filter { it.imdbId == t.imdbId }.maxByOrNull { it.updatedAt }
      val hiddenAt = watch.hidden[t.imdbId]
      if (touched == null || (hiddenAt != null && touched.updatedAt <= hiddenAt)) null else t to touched.updatedAt
    }
    .sortedByDescending { it.second }
    .map { it.first }
}

fun runtime(min: Int?): String? = min?.let { if (it >= 60) "${it / 60}h ${it % 60}min" else "${it}min" }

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

fun progressOf(t: LibraryRow, snap: Snapshot): Progress? {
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
