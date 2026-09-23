package io.github.elsmr.skoop.player

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.view.Display

// What this box decodes, in the names ffmpeg (and the daemon's probe) use,
// so `fit` on the daemon and the file-or-HLS choice here read the same list.
// `dv` is Dolby Vision as the probe names it: a file carrying it is only
// taken as it is when a DV decoder exists; Media3 has no base-layer fallback
// for profile 7, and the remux drops the DV layers for everyone else.
data class Caps(val video: Set<String>, val audio: Set<String>, val hdr: Boolean) {
  val codecs: List<String>
    get() = (video + audio).toList()
}

private val VIDEO =
  mapOf(
    "h264" to MediaFormat.MIMETYPE_VIDEO_AVC,
    "hevc" to MediaFormat.MIMETYPE_VIDEO_HEVC,
    "av1" to MediaFormat.MIMETYPE_VIDEO_AV1,
    "vp9" to MediaFormat.MIMETYPE_VIDEO_VP9,
    "mpeg4" to MediaFormat.MIMETYPE_VIDEO_MPEG4,
    "dv" to MediaFormat.MIMETYPE_VIDEO_DOLBY_VISION,
  )
private val AUDIO =
  mapOf(
    "aac" to MediaFormat.MIMETYPE_AUDIO_AAC,
    "ac3" to MediaFormat.MIMETYPE_AUDIO_AC3,
    "eac3" to MediaFormat.MIMETYPE_AUDIO_EAC3,
    "dts" to MediaFormat.MIMETYPE_AUDIO_DTS,
    "truehd" to "audio/true-hd",
    "opus" to MediaFormat.MIMETYPE_AUDIO_OPUS,
    "flac" to MediaFormat.MIMETYPE_AUDIO_FLAC,
    "mp3" to MediaFormat.MIMETYPE_AUDIO_MPEG,
    "vorbis" to MediaFormat.MIMETYPE_AUDIO_VORBIS,
  )
// Bitstream formats an HDMI sink may take as they are (AudioManager API 29+).
private val PASSTHROUGH =
  mapOf(
    "ac3" to AudioFormat.ENCODING_AC3,
    "eac3" to AudioFormat.ENCODING_E_AC3,
    "dts" to AudioFormat.ENCODING_DTS,
    "truehd" to AudioFormat.ENCODING_DOLBY_TRUEHD,
  )

fun probeCaps(context: Context): Caps {
  val list = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder }
  val decodes = { mime: String -> list.any { c -> c.supportedTypes.any { it.equals(mime, ignoreCase = true) } } }
  val video = VIDEO.filterValues(decodes).keys
  val audio = AUDIO.filterValues(decodes).keys.toMutableSet()
  if (Build.VERSION.SDK_INT >= 29) {
    val attrs =
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
        .build()
    for ((name, enc) in PASSTHROUGH) {
      val fmt =
        AudioFormat.Builder()
          .setEncoding(enc)
          .setSampleRate(48000)
          .setChannelMask(AudioFormat.CHANNEL_OUT_5POINT1)
          .build()
      val ok: Boolean = runCatching { AudioTrack.isDirectPlaybackSupported(fmt, attrs) }.getOrDefault(false)
      if (ok) audio += name
    }
  }
  val display = context.getSystemService(android.view.WindowManager::class.java)?.defaultDisplay
  val hdr =
    display?.hdrCapabilities?.supportedHdrTypes?.any {
      it == Display.HdrCapabilities.HDR_TYPE_HDR10 ||
        it == Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS ||
        it == Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION ||
        it == Display.HdrCapabilities.HDR_TYPE_HLG
    } == true
  return Caps(video, audio, hdr)
}
