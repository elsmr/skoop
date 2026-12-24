package io.github.elsmr.skoop.cast

import android.content.Context
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import com.google.android.gms.cast.MediaError
import com.google.android.gms.cast.MediaInfo
import com.google.android.gms.cast.MediaLoadRequestData
import com.google.android.gms.cast.MediaMetadata
import com.google.android.gms.cast.MediaStatus as CastStatus
import com.google.android.gms.cast.tv.CastReceiverContext
import com.google.android.gms.cast.tv.CastReceiverOptions
import com.google.android.gms.cast.tv.ReceiverOptionsProvider
import com.google.android.gms.cast.tv.SenderInfo
import com.google.android.gms.cast.tv.media.MediaException
import com.google.android.gms.cast.tv.media.MediaLoadCommandCallback
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import io.github.elsmr.skoop.player.Caps
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

// What the daemon asked this TV to play: the URL it minted (token and remux
// already decided there) and the page's subtitle pick, null for none.
data class Load(
  val imdbId: String,
  val key: String,
  val url: String,
  val start: Double,
  val title: String?,
  val subtitle: String?,
)

// The Cast media channel's status, in seconds; an idle reason marks the end of a session.
data class MediaStatus(
  val state: String,
  val currentTime: Double,
  val duration: Double?,
  val contentId: String,
  val idleReason: String? = null,
)

// The player screen while it is up: the daemon's commands land here.
interface Controls {
  fun play()

  fun pause()

  fun seekTo(seconds: Double)

  fun stop()

  fun subtitles(id: String?)

  fun status(): MediaStatus
}

// Skoop's own channel next to the media namespace: caps out, subtitles in, as packages/receiver has it.
const val NS = "urn:x-cast:skoop"

// Named in the manifest; the Cast stack reads it before anything of ours runs.
class Options : ReceiverOptionsProvider {
  override fun getOptions(context: Context): CastReceiverOptions =
    CastReceiverOptions.Builder(context).setStatusText("skoop").setCustomNamespaces(listOf(NS)).build()
}

// This TV as a Cast receiver: the box's Cast stack starts the app for a
// LAUNCH of Skoop's app id and carries the media channel; MediaManager turns
// LOAD/PLAY/PAUSE/SEEK/STOP into MediaSession callbacks and reads MEDIA_STATUS
// off the session's state, so the daemon drives it as it drives the web
// receiver. Everything here runs on the main thread, where the player lives.
class Receiver(context: Context, private val caps: Caps) {
  private val cast = CastReceiverContext.getInstance()
  private val media = cast.mediaManager
  private val session = MediaSessionCompat(context, "skoop")
  private var controls: Controls? = null
  // A LOAD that arrived before the screen that opens the player was up.
  private var pending: Load? = null

  var onLoad: ((Load) -> Unit)? = null
    set(fn) {
      field = fn
      pending?.let {
        pending = null
        fn?.invoke(it)
      }
    }

  init {
    session.setCallback(
      object : MediaSessionCompat.Callback() {
        override fun onPlay() {
          controls?.play()
        }

        override fun onPause() {
          controls?.pause()
        }

        override fun onSeekTo(pos: Long) {
          controls?.seekTo(pos / 1000.0)
        }

        override fun onStop() {
          controls?.let {
            report(it.status().copy(state = "IDLE", idleReason = "CANCELLED"))
            it.stop()
          }
        }
      },
    )
    session.isActive = true
    media.setSessionCompatToken(session.sessionToken)
    media.setMediaLoadCommandCallback(
      object : MediaLoadCommandCallback() {
        override fun onLoad(senderId: String?, request: MediaLoadRequestData): Task<MediaLoadRequestData> {
          val load =
            asLoad(request)
              ?: return Tasks.forException(
                MediaException(
                  MediaError.Builder()
                    .setDetailedErrorCode(MediaError.DetailedErrorCode.LOAD_FAILED)
                    .setReason(MediaError.ERROR_REASON_INVALID_REQUEST)
                    .build(),
                ),
              )
          media.setDataFromLoad(request)
          val fn = onLoad
          if (fn == null) pending = load else fn(load)
          return Tasks.forResult(request)
        }
      },
    )
    cast.setMessageReceivedListener(NS) { _, _, message ->
      val frame =
        runCatching { Json.parseToJsonElement(message).jsonObject }.getOrNull() ?: return@setMessageReceivedListener
      if (frame["type"]?.jsonPrimitive?.content == "subtitles" && "track" in frame)
        controls?.subtitles(
          frame["track"]?.let {
            if (it is JsonNull) null else subtitleId(it.jsonObject["url"]?.jsonPrimitive?.content)
          },
        )
    }
    // The daemon waits for the caps right after it connects; they decide file or remux.
    cast.registerEventCallback(
      object : CastReceiverContext.EventCallback() {
        override fun onSenderConnected(info: SenderInfo) = cast.sendMessage(NS, info.senderId, capsFrame.toString())
      },
    )
  }

  private val capsFrame = buildJsonObject {
    put("type", "caps")
    put("codecs", buildJsonArray { caps.codecs.forEach { add(it) } })
    put("hdr", caps.hdr)
    // ExoPlayer demuxes Matroska itself: the file as it is, when the codecs fit.
    put("direct", true)
  }

  // The screen that plays from now on. What it plays is the session's media
  // whether the daemon asked for it or the viewer did, so a phone sees both.
  fun attach(c: Controls) {
    controls = c
    val s = c.status()
    media.setDataFromLoad(
      MediaLoadRequestData.Builder()
        .setMediaInfo(
          MediaInfo.Builder(s.contentId)
            .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED)
            .setContentType("video/mp4")
            .build(),
        )
        .setCurrentTime((s.currentTime * 1000).toLong())
        .setAutoplay(true)
        .build(),
    )
    media.mediaStatusModifier.setIdleReason(null)
    report(s)
  }

  // Leaving without a final word is a cancel; a screen replaced by the next one says nothing.
  fun detach(c: Controls) {
    if (controls !== c) return
    if (media.mediaStatusModifier.idleReason == null) report(c.status().copy(state = "IDLE", idleReason = "CANCELLED"))
    controls = null
  }

  // The SDK broadcasts MEDIA_STATUS on every session change, so this is the cadence senders hear.
  fun report(s: MediaStatus) {
    media.mediaStatusModifier.setIdleReason(
      when (s.idleReason) {
        "FINISHED" -> CastStatus.IDLE_REASON_FINISHED
        "CANCELLED" -> CastStatus.IDLE_REASON_CANCELED
        "ERROR" -> CastStatus.IDLE_REASON_ERROR
        else -> null
      },
    )
    session.setMetadata(
      MediaMetadataCompat.Builder()
        .putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, s.contentId)
        .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, ((s.duration ?: 0.0) * 1000).toLong())
        .build(),
    )
    val state =
      when (s.state) {
        "PLAYING" -> PlaybackStateCompat.STATE_PLAYING
        "PAUSED" -> PlaybackStateCompat.STATE_PAUSED
        "BUFFERING" -> PlaybackStateCompat.STATE_BUFFERING
        else -> PlaybackStateCompat.STATE_STOPPED
      }
    session.setPlaybackState(
      PlaybackStateCompat.Builder()
        .setActions(
          PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SEEK_TO or
            PlaybackStateCompat.ACTION_STOP,
        )
        .setState(state, (s.currentTime * 1000).toLong(), if (state == PlaybackStateCompat.STATE_PLAYING) 1f else 0f)
        .build(),
    )
  }

  // The media channel only says IDLE/ERROR; this carries what went wrong.
  fun error(code: String, reason: String) {
    val frame = buildJsonObject {
      put("type", "error")
      put("code", code)
      put("reason", reason)
    }
      .toString()
    cast.senders.forEach { cast.sendMessage(NS, it.senderId, frame) }
  }

  private fun asLoad(request: MediaLoadRequestData): Load? {
    val info = request.mediaInfo ?: return null
    val url = info.contentId
    val m = Regex("/media/(tt\\d+)/(movie|S\\d{2}E\\d{2})/(file|hls/master\\.m3u8)(\\?|$)").find(url) ?: return null
    val track = request.customData?.optJSONObject("track")
    return Load(
      imdbId = m.groupValues[1],
      key = m.groupValues[2],
      url = url,
      start = request.currentTime / 1000.0,
      title = info.metadata?.getString(MediaMetadata.KEY_TITLE),
      subtitle = track?.optString("url")?.let(::subtitleId),
    )
  }

  // The daemon names a track by URL (…/subs/:id?access_token=…); the app fetches it by id with its own bearer.
  private fun subtitleId(url: String?) = url?.let { Regex("/subs/([^/?]+)").find(it)?.groupValues?.get(1) }
}
