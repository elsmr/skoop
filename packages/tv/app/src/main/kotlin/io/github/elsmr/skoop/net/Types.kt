package io.github.elsmr.skoop.net

import kotlinx.serialization.Serializable

// Mirrors of @skoop/api's wire types, the fields this app reads. Unknown keys are ignored.

@Serializable
data class Ratings(val imdb: Double? = null, val rottenTomatoes: Double? = null, val tmdb: Double? = null)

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
  val latestOwned: String? = null,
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
  val title: String get() = item?.title ?: folder.substringBefore(" [imdbid-").replace(Regex(" \\(\\d{4}\\)$"), "")
  val year: Int? get() = item?.year ?: Regex("\\((\\d{4})\\)").find(folder)?.groupValues?.get(1)?.toInt()
  // Files probed and on disk; a folder alone is not playable.
  val onDisk: Boolean get() = (media?.files ?: 0) > 0
}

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

@Serializable
data class Season(val season: Int, val episodes: List<Episode>)

@Serializable
data class ItemDetail(val item: MediaItem, val owned: Boolean, val seasons: List<Season>)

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
data class Timing(val offset: Double, val rate: Double)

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
) {
  val label: String get() = listOfNotNull(lang?.let(::language), title?.takeIf { it.lowercase() != lang?.lowercase() }, if (forced) "forced" else null, if (sdh) "SDH" else null).joinToString(" · ").ifEmpty { id }
}

fun language(code: String): String = java.util.Locale.forLanguageTag(code.take(3).let { if (it.length == 3) it else code }).getDisplayLanguage(java.util.Locale.ENGLISH).ifEmpty { code }

// Tracks are tagged en, eng or en-US; the device says en-US. All compare as ISO 639-2.
fun iso3(code: String): String = runCatching { java.util.Locale.forLanguageTag(code).isO3Language }.getOrNull()?.ifEmpty { null } ?: code.lowercase()

@Serializable
data class Skip(val kind: String, val start: Double, val end: Double? = null, val confirmed: Boolean)

@Serializable
data class Trickplay(val interval: Double, val cols: Int, val rows: Int)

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
  fun partway(imdbId: String, key: String?): WatchView? =
    rows.firstOrNull { it.imdbId == imdbId && it.key == key && !it.watched && it.position > 0 }
}

// The file a title's card opens: a movie, or the show's next episode (else its latest on disk).
fun targetKey(t: LibraryRow, watch: WatchState?): String? =
  if (!t.onDisk) null else if (t.kind == "movie") "movie" else watch?.next?.get(t.imdbId) ?: t.episodes?.latestOwned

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

fun runtime(min: Int?): String? = min?.let { if (it >= 60) "${it / 60} h ${it % 60} min" else "$it min" }
