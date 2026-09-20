package io.github.elsmr.skoop.net

import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

// What the daemon asked this TV to play: the URL it minted (token and remux
// already decided there) and the page's subtitle pick, null for none.
data class Load(val imdbId: String, val key: String, val url: String, val start: Double, val title: String?, val subtitle: String?)

// The Cast media channel's status, in seconds; an idle reason marks the end of a session.
data class MediaStatus(val state: String, val currentTime: Double, val duration: Double?, val contentId: String, val idleReason: String? = null)

// The player screen while it is up: the daemon's commands land here.
interface Controls {
  fun play()
  fun pause()
  fun seekTo(seconds: Double)
  fun stop()
  fun subtitles(id: String?)
  fun status(): MediaStatus
}

// The daemon's /ws/player: this TV as a cast target for as long as the app is
// in the foreground. JSON frames in the Cast media channel's shape (LOAD,
// PLAY, PAUSE, SEEK, STOP, GET_STATUS in; MEDIA_STATUS with the requestId
// back) plus the app's own hello. Every command is answered from the main
// thread, where the player lives.
class PlayerSocket(private val daemon: Daemon, http: OkHttpClient, private val hello: JsonObject) {
  // Bun drops a socket silent for 60 s; a ping every 30 s keeps it heard and notices a dead link.
  private val http = http.newBuilder().pingInterval(30, TimeUnit.SECONDS).build()
  private val main = Handler(Looper.getMainLooper())
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private var ws: WebSocket? = null
  private var wanted = false
  private var retry: Job? = null
  private var failures = 0
  // Each screen that attaches is one media session; a status with an idle
  // reason ends it and no later report may reopen it.
  private var controls: Controls? = null
  private var sessionId = 0
  private var ended = true
  private var pendingLoad: Int? = null

  var onLoad: ((Load) -> Unit)? = null

  fun open() {
    wanted = true
    if (ws == null && retry == null) connect()
  }

  fun close() {
    wanted = false
    retry?.cancel(); retry = null
    ws?.close(1000, "background"); ws = null
  }

  private fun connect() {
    retry = null
    scope.launch {
      val base = daemon.base ?: return@launch
      val token = daemon.accessToken() ?: return@launch
      val req = Request.Builder().url(base.replaceFirst("http", "ws") + "/ws/player").header("Authorization", "Bearer $token").build()
      ws = http.newWebSocket(req, listener)
    }
  }

  private fun reconnect() {
    ws = null
    if (!wanted || retry != null) return
    val wait = (1000L shl failures.coerceAtMost(5))
    failures += 1
    retry = scope.launch { delay(wait); if (wanted) connect() }
  }

  private val listener = object : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      failures = 0
      webSocket.send(hello.toString())
      // A socket that came back mid-film: the daemon has a fresh session and no idea what plays.
      main.post { controls?.let { report(it.status()) } }
    }
    override fun onMessage(webSocket: WebSocket, text: String) {
      val frame = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return
      main.post { handle(frame) }
    }
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { main.post { if (ws === webSocket) reconnect() } }
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { main.post { if (ws === webSocket) reconnect() } }
  }

  private fun handle(frame: JsonObject) {
    val requestId = frame["requestId"]?.jsonPrimitive?.intOrNull
    val c = controls
    when (frame["type"]?.jsonPrimitive?.content) {
      "LOAD" -> {
        val load = asLoad(frame) ?: return reply(requestId, "LOAD_FAILED")
        pendingLoad = requestId
        onLoad?.invoke(load)
      }
      "GET_STATUS" -> send(statusFrame(c?.status(), requestId))
      "PLAY" -> if (c == null) reply(requestId, "INVALID_PLAYER_STATE") else { c.play(); send(statusFrame(c.status(), requestId)) }
      "PAUSE" -> if (c == null) reply(requestId, "INVALID_PLAYER_STATE") else { c.pause(); send(statusFrame(c.status(), requestId)) }
      "SEEK" -> if (c == null) reply(requestId, "INVALID_PLAYER_STATE") else {
        frame["currentTime"]?.jsonPrimitive?.doubleOrNull?.let(c::seekTo)
        send(statusFrame(c.status(), requestId))
      }
      "STOP" -> if (c == null) reply(requestId, "INVALID_PLAYER_STATE") else {
        report(c.status().copy(state = "IDLE", idleReason = "CANCELLED"), requestId)
        c.stop()
      }
      "subtitles" -> if (c != null && "track" in frame) c.subtitles(frame["track"]?.let { if (it is JsonNull) null else subtitleId(it.jsonObject["url"]?.jsonPrimitive?.content) })
    }
  }

  // The screen that plays from now on; the reply to a LOAD waits for it.
  fun attach(c: Controls) {
    controls = c
    sessionId += 1
    ended = false
    val id = pendingLoad
    pendingLoad = null
    send(statusFrame(c.status(), id))
  }

  // Leaving without a final word is a cancel; a screen replaced by the next one says nothing.
  fun detach(c: Controls) {
    if (controls !== c) return
    if (!ended) report(c.status().copy(state = "IDLE", idleReason = "CANCELLED"))
    controls = null
  }

  fun report(s: MediaStatus, requestId: Int? = null) {
    if (ended) return
    if (s.idleReason != null) ended = true
    send(statusFrame(s, requestId))
  }

  // The media channel only says IDLE/ERROR; this carries what went wrong.
  fun error(code: String, reason: String) = send(buildJsonObject { put("type", "error"); put("code", code); put("reason", reason) })

  private fun reply(requestId: Int?, type: String) = send(buildJsonObject { put("type", type); if (requestId != null) put("requestId", requestId) })

  private fun send(frame: JsonObject) { ws?.send(frame.toString()) }

  private fun statusFrame(s: MediaStatus?, requestId: Int?) = buildJsonObject {
    put("type", "MEDIA_STATUS")
    if (requestId != null) put("requestId", requestId)
    put("status", buildJsonArray {
      if (s != null) add(buildJsonObject {
        put("mediaSessionId", sessionId)
        put("playerState", s.state)
        put("currentTime", s.currentTime)
        if (s.idleReason != null) put("idleReason", s.idleReason)
        put("media", buildJsonObject { put("contentId", s.contentId); put("duration", s.duration) })
      })
    })
  }

  private fun asLoad(frame: JsonObject): Load? {
    val media = frame["media"]?.jsonObject ?: return null
    val url = media["contentId"]?.jsonPrimitive?.content ?: return null
    val m = Regex("/media/(tt\\d+)/(movie|S\\d{2}E\\d{2})/(file|hls/master\\.m3u8)(\\?|$)").find(url) ?: return null
    val custom = frame["customData"]?.jsonObject
    return Load(
      imdbId = m.groupValues[1],
      key = m.groupValues[2],
      url = url,
      start = frame["currentTime"]?.jsonPrimitive?.doubleOrNull ?: 0.0,
      title = media["metadata"]?.jsonObject?.get("title")?.jsonPrimitive?.content,
      subtitle = custom?.get("track")?.let { if (it is JsonNull) null else subtitleId(it.jsonObject["url"]?.jsonPrimitive?.content) },
    )
  }

  // The daemon names a track by URL (…/subs/:id?access_token=…); the app fetches it by id with its own bearer.
  private fun subtitleId(url: String?) = url?.let { Regex("/subs/([^/?]+)").find(it)?.groupValues?.get(1) }
}
