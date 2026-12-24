package io.github.elsmr.skoop.player

import io.github.elsmr.skoop.net.iso3
import io.github.elsmr.skoop.wire.MediaFile
import io.github.elsmr.skoop.wire.Stream
import io.github.elsmr.skoop.wire.SubtitleTrack

// What a hand-picked track is, for finding its like in the next episode: indexes and ids differ
// from file to file.
data class Kind(val lang: String?, val commentary: Boolean, val sdh: Boolean = false, val forced: Boolean = false)

// `subtitles` null: nothing picked; a pick of null: turned off by hand.
data class Picks(val audio: Kind? = null, val subtitles: SubtitlePick? = null)

data class SubtitlePick(val kind: Kind?)

private fun commentary(title: String?) = title?.contains("commentary", ignoreCase = true) == true

val Stream.kind
  get() = Kind(lang?.let(::iso3), commentary(title))

val SubtitleTrack.kind
  get() = Kind(lang?.let(::iso3), commentary(title), sdh, forced)

fun Picks.audioIn(file: MediaFile): Stream? = audio?.let { k -> file.audio.firstOrNull { it.kind == k } }

fun Picks.subtitleIn(file: MediaFile): SubtitleTrack? =
  subtitles?.kind?.let { k -> file.subtitles.firstOrNull { it.kind == k } }
