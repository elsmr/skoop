package io.github.elsmr.skoop.net

import android.content.SharedPreferences
import android.util.Log
import androidx.core.content.edit
import io.github.elsmr.skoop.wire.API_LEVEL
import io.github.elsmr.skoop.wire.AddRequest
import io.github.elsmr.skoop.wire.AddResult
import io.github.elsmr.skoop.wire.Device
import io.github.elsmr.skoop.wire.Follow
import io.github.elsmr.skoop.wire.FollowRequest
import io.github.elsmr.skoop.wire.Health
import io.github.elsmr.skoop.wire.ItemDetail
import io.github.elsmr.skoop.wire.LibraryPage
import io.github.elsmr.skoop.wire.LibraryRow
import io.github.elsmr.skoop.wire.MediaFile
import io.github.elsmr.skoop.wire.PlaybackView
import io.github.elsmr.skoop.wire.SearchHit
import io.github.elsmr.skoop.wire.SearchPage
import io.github.elsmr.skoop.wire.Snapshot
import io.github.elsmr.skoop.wire.UserPrefs
import io.github.elsmr.skoop.wire.WatchState
import java.io.IOException
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.FormBody
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

// The most rows a page of a list holds (contract ids.ts PAGE_MAX).
private const val PAGE_MAX = 500

// What the daemon said, or why it did not.
sealed interface Outcome<out T> {
  data class Ok<T>(val value: T) : Outcome<T>

  data class Err(val message: String, val status: Int? = null) : Outcome<Nothing>
}

@Serializable
data class DeviceAuthorization(
  val device_code: String,
  val user_code: String,
  val verification_uri: String,
  val expires_in: Int,
  val interval: Int,
)

@Serializable private data class Grant(val access_token: String, val refresh_token: String? = null, val expires_in: Int)

@Serializable data class Me(val name: String, val role: String)

// The oldest server API level this app works with; API_LEVEL, generated from the contract, is the newest.
const val MIN_API_LEVEL = 1

enum class Mismatch {
  ServerTooOld,
  AppTooOld,
}

// A server from before API levels reports none; its wire is level 1.
fun mismatch(health: Health): Mismatch? {
  val level = health.apiLevel ?: 1
  return when {
    level < MIN_API_LEVEL -> Mismatch.ServerTooOld
    level > API_LEVEL -> Mismatch.AppTooOld
    else -> null
  }
}

@Serializable private data class OAuthError(val error: String, val error_description: String? = null)

// The address to keep for the one asked: the one that answered. Tokens go to it, so a redirect may
// only make it more secure, not leave the host (desktop main.rs landed). Kept as typed, an address
// that redirects cannot be signed in at: the redirect turns the POST for a code into a GET.
fun landed(asked: HttpUrl, answered: HttpUrl): Outcome<String> {
  val base = answered.newBuilder().query(null).build().toString().removeSuffix("/health")
  return when {
    asked.host != answered.host ->
      Outcome.Err("${asked.host} redirects to ${answered.host}. If that is your server, enter that address instead.")
    asked.isHttps && !answered.isHttps -> Outcome.Err("${asked.host} redirects to $base, which is not encrypted.")
    else -> Outcome.Ok(base)
  }
}

// The device grant's answers while nobody has typed the code yet (RFC 8628 §3.5).
sealed interface Poll {
  data object Pending : Poll

  data object SlowDown : Poll

  data object Expired : Poll

  data object Denied : Poll

  data object SignedIn : Poll

  data class Failed(val message: String) : Poll
}

// The daemon as this TV knows it: where it is, and the tokens it issued.
// Tokens live in app-private preferences; the bearer goes on every request
// as a header (unlike the web app, this client can set one).
class Daemon(private val prefs: SharedPreferences, val http: OkHttpClient) {
  private val json = Json { ignoreUnknownKeys = true }
  // Refresh tokens rotate and a replay revokes the whole family, so two
  // requests noticing an expired token at once must not both refresh.
  private val refreshing = Mutex()

  val base: String?
    get() = prefs.getString(KEY_BASE, null)

  val signedIn: Boolean
    get() = prefs.getString(KEY_REFRESH, null) != null

  // Everything but the device id: the same box re-pairing replaces its old entry on the web.
  fun forget() = prefs.edit {
    remove(KEY_BASE)
    remove(KEY_ACCESS)
    remove(KEY_REFRESH)
    remove(KEY_UNTIL)
    remove(KEY_USER)
  }

  // Minted once per install, so the web can tell this box from another.
  val deviceId: String
    get() =
      prefs.getString(KEY_DEVICE, null)
        ?: java.util.UUID.randomUUID().toString().also { prefs.edit { putString(KEY_DEVICE, it) } }

  // Who the TV signed in as, from the id_token; shown on the settings screen.
  val userName: String?
    get() = prefs.getString(KEY_USER, null)

  // Tells the daemon the refresh token is done with (RFC 7009), then drops everything local.
  suspend fun signOut() =
    withContext(Dispatchers.IO) {
      val base = base
      val refresh = prefs.getString(KEY_REFRESH, null)
      if (base != null && refresh != null) {
        val body =
          FormBody.Builder()
            .add("token", refresh)
            .add("token_type_hint", "refresh_token")
            .add("client_id", CLIENT)
            .build()
        runCatching { http.newCall(Request.Builder().url("$base/oauth/revoke").post(body).build()).execute().close() }
      }
      forget()
    }

  // /health is public; it says whether the address is a daemon at all, and which API level it speaks.
  suspend fun probe(url: String): Outcome<Health> {
    val normalized = url.trim().trimEnd('/').let { if ("://" in it) it else "http://$it" }
    return health(normalized) { prefs.edit { putString(KEY_BASE, it) } }
  }

  // The one request that follows a redirect; `onBase` gets the address that answered.
  suspend fun health(at: String? = base, onBase: (String) -> Unit = {}): Outcome<Health> =
    withContext(Dispatchers.IO) {
      val base = at ?: return@withContext Outcome.Err("no daemon address")
      val asked = "$base/health".toHttpUrlOrNull() ?: return@withContext Outcome.Err("$base is not an address.")
      val following = http.newBuilder().followRedirects(true).followSslRedirects(true).build()
      val said =
        ask(Request.Builder().url(asked).build(), following) ?: return@withContext Outcome.Err("No answer from $base.")
      val at = landed(asked, said.url)
      if (at !is Outcome.Ok) return@withContext at as Outcome.Err
      if (!said.ok) return@withContext Outcome.Err("${at.value} answered ${said.code}.", said.code)
      runCatching { json.decodeFromString<Health>(said.text) }
        .map { h -> Outcome.Ok(h) }
        .getOrElse { Outcome.Err("${at.value} answered, but it is not a Skoop server.") }
        .also { r -> if (r is Outcome.Ok) onBase(at.value) }
    }

  suspend fun deviceAuthorization(device: Device): Outcome<DeviceAuthorization> =
    withContext(Dispatchers.IO) {
      val base = base ?: return@withContext Outcome.Err("no daemon address")
      val body =
        FormBody.Builder()
          .add("client_id", CLIENT)
          .add("device_id", device.id)
          .add("device_name", device.name)
          .apply { device.model?.let { add("device_model", it) } }
          .build()
      call(Request.Builder().url("$base/oauth/device_authorization").post(body).build()) {
        Outcome.Ok(json.decodeFromString<DeviceAuthorization>(it))
      }
    }

  suspend fun pollToken(deviceCode: String): Poll =
    withContext(Dispatchers.IO) {
      val base = base ?: return@withContext Poll.Failed("no daemon address")
      val body =
        FormBody.Builder()
          .add("grant_type", DEVICE_GRANT)
          .add("client_id", CLIENT)
          .add("device_code", deviceCode)
          .build()
      val said =
        ask(Request.Builder().url("$base/oauth/token").post(body).build())
          ?: return@withContext Poll.Failed("No answer from $base.")
      if (said.ok) {
        val grant = grant(said.text) ?: return@withContext Poll.Failed("$base answered, but not with a sign-in.")
        store(grant)
        return@withContext Poll.SignedIn
      }
      val err = runCatching { json.decodeFromString<OAuthError>(said.text) }.getOrNull()
      when (err?.error) {
        "authorization_pending" -> Poll.Pending
        "slow_down" -> Poll.SlowDown
        "expired_token" -> Poll.Expired
        "access_denied" -> Poll.Denied
        else -> Poll.Failed(err?.error_description ?: "token endpoint answered ${said.code}")
      }
    }

  // The access token to send: the stored one while it has time left, else a
  // refreshed one, else the stale one (the daemon's 401 says more than a
  // guess would). Null only when there is nothing at all.
  suspend fun accessToken(): String? {
    fresh()?.let {
      return it
    }
    return refresh() ?: prefs.getString(KEY_ACCESS, null)
  }

  private fun fresh(): String? {
    val until = prefs.getLong(KEY_UNTIL, 0)
    val current = prefs.getString(KEY_ACCESS, null)
    return if (current != null && System.currentTimeMillis() + 30_000 < until) current else null
  }

  // Null when no fresh token came. Only the daemon refusing the refresh
  // token (400: revoked, replayed, gone) ends the session; a network failure
  // keeps everything for next time. `refused` is a token the daemon answered
  // with a 401, which may have time left: a revoked sign-in ends before it does.
  private suspend fun refresh(refused: String? = null): String? = refreshing.withLock {
    // Whoever held the lock before us may have done the work already.
    fresh()
      ?.takeIf { it != refused }
      ?.let {
        return@withLock it
      }
    exchange()
  }

  private suspend fun exchange(): String? =
    withContext(Dispatchers.IO) {
      val base = base ?: return@withContext null
      val refresh = prefs.getString(KEY_REFRESH, null) ?: return@withContext null
      val body =
        FormBody.Builder()
          .add("grant_type", "refresh_token")
          .add("client_id", CLIENT)
          .add("refresh_token", refresh)
          .build()
      val said = ask(Request.Builder().url("$base/oauth/token").post(body).build()) ?: return@withContext null
      if (!said.ok) {
        if (said.code == 400)
          prefs.edit {
            remove(KEY_ACCESS)
            remove(KEY_REFRESH)
            remove(KEY_UNTIL)
          }
        return@withContext null
      }
      grant(said.text)?.let(::store)?.access_token
    }

  // Null for a page a proxy put in its place.
  private fun grant(text: String): Grant? = runCatching { json.decodeFromString<Grant>(text) }.getOrNull()

  private fun store(g: Grant): Grant {
    prefs.edit {
      putString(KEY_ACCESS, g.access_token)
      putLong(KEY_UNTIL, System.currentTimeMillis() + g.expires_in * 1000L)
      if (g.refresh_token != null) putString(KEY_REFRESH, g.refresh_token)
    }
    return g
  }

  // Remembered after sign-in so the settings screen has it before any request answers.
  suspend fun whoami(): Outcome<Me> =
    get("/api/me") { json.decodeFromString<Me>(it) }
      .also { if (it is Outcome.Ok) prefs.edit { putString(KEY_USER, it.value.name) } }

  // The stored access token as is, for callers that cannot suspend (the image
  // loader's interceptor); `get` keeps it fresh as a side effect.
  fun bearerNow(): String? = prefs.getString(KEY_ACCESS, null)

  // A relative API path (posters come as /api/images?u=…) made absolute.
  fun url(path: String): String = (base ?: "") + path

  // The JSON API as the signed-in user; one retry through a refresh on 401.
  suspend fun <T> get(path: String, parse: (String) -> T): Outcome<T> = send("GET", path, null, parse = parse)

  suspend fun put(path: String, body: String, trace: String? = null): Outcome<Unit> = send("PUT", path, body, trace) {}

  suspend fun delete(path: String): Outcome<Unit> = send("DELETE", path, null) {}

  private suspend fun <T> send(
    method: String,
    path: String,
    body: String?,
    trace: String? = null,
    parse: (String) -> T,
  ): Outcome<T> =
    withContext(Dispatchers.IO) {
      val base = base ?: return@withContext Outcome.Err("no daemon address")
      val token = accessToken() ?: return@withContext Outcome.Err("signed out", 401)
      val payload = body?.toRequestBody("application/json".toMediaType())
      val req =
        Request.Builder()
          .url("$base$path")
          .method(method, payload)
          .header("Authorization", "Bearer $token")
          .apply { if (trace != null) header("traceparent", trace) }
          .build()
      val first = call(req) { Outcome.Ok(parse(it)) }
      if (first !is Outcome.Err || first.status != 401) return@withContext first
      val again = refresh(token) ?: return@withContext Outcome.Err("signed out", 401)
      call(req.newBuilder().header("Authorization", "Bearer $again").build()) { Outcome.Ok(parse(it)) }
    }

  // ---- what the screens read ---------------------------------------------

  // Every title, a page at a time. A daemon from before paging answers with the bare list.
  suspend fun library(): Outcome<List<LibraryRow>> {
    val all = mutableListOf<LibraryRow>()
    do {
      val page =
        when (
          val got =
            get("/api/library?limit=$PAGE_MAX&offset=${all.size}") { body ->
              if (body.trimStart().startsWith("[")) LibraryPage(json.decodeFromString<List<LibraryRow>>(body), 0)
              else json.decodeFromString<LibraryPage>(body)
            }
        ) {
          is Outcome.Err -> return got
          is Outcome.Ok -> got.value
        }
      all += page.rows
    } while (page.rows.isNotEmpty() && all.size < page.total)
    return Outcome.Ok(all)
  }

  suspend fun watch(): Outcome<WatchState> = get("/api/watch") { json.decodeFromString(it) }

  suspend fun item(imdbId: String): Outcome<ItemDetail> = get("/api/items/$imdbId") { json.decodeFromString(it) }

  // A file still downloading is listed from its first sight, but has nothing to play until it is ready.
  suspend fun files(imdbId: String): Outcome<List<MediaFile>> =
    get("/api/items/$imdbId/files") { body ->
      json.decodeFromString<List<MediaFile>>(body).filter { it.downloading?.ready != false }
    }

  // `trace` puts the report in the playback's trace, beside the requests it made.
  suspend fun report(
    imdbId: String,
    key: String,
    position: Double,
    duration: Double?,
    trace: String? = null,
  ): Outcome<Unit> =
    put(
      "/api/watch/$imdbId/$key",
      buildJsonObject {
        put("position", position)
        if (duration != null) put("duration", duration)
      }
        .toString(),
      trace,
    )

  // Asks for the keyframe index HLS needs; the file reads `indexed` once it is there.
  suspend fun index(imdbId: String, key: String): Outcome<Unit> = send("POST", "/api/items/$imdbId/index/$key", "") {}

  // What the player saw, logged by the daemon inside the playback's trace (Player.tsx does the same).
  suspend fun playback(imdbId: String, key: String, event: JsonObject, trace: String): Outcome<Unit> =
    send("POST", "/api/playback/$imdbId/$key", event.toString(), trace) {}

  suspend fun markWatched(imdbId: String, key: String, trace: String? = null): Outcome<Unit> =
    put("/api/watch/$imdbId/$key", buildJsonObject { put("watched", true) }.toString(), trace)

  // One file: watched, or back to unwatched with its position cleared.
  suspend fun setWatched(imdbId: String, key: String, watched: Boolean): Outcome<Unit> =
    put("/api/watch/$imdbId/$key", buildJsonObject { put("watched", watched) }.toString())

  // The whole title (every episode) watched or not, or off the Continue watching row.
  suspend fun markTitle(imdbId: String, watched: Boolean): Outcome<Unit> =
    put("/api/watch/$imdbId", buildJsonObject { put("watched", watched) }.toString())

  suspend fun hideResume(imdbId: String): Outcome<Unit> =
    put("/api/watch/$imdbId", buildJsonObject { put("hidden", true) }.toString())

  suspend fun prefs(): Outcome<UserPrefs> = get("/api/me/prefs") { json.decodeFromString(it) }

  // A patch: keys absent from it keep their value; the reply is the whole record.
  suspend fun setPrefs(patch: String): Outcome<UserPrefs> =
    send("PATCH", "/api/me/prefs", patch) { json.decodeFromString(it) }

  suspend fun status(): Outcome<Snapshot> = get("/api/status") { json.decodeFromString(it) }

  // The first page only: a TV shows one row of hits, not every match.
  suspend fun search(q: String): Outcome<List<SearchHit>> =
    get("/api/search?q=${URLEncoder.encode(q, "UTF-8")}&limit=40") { json.decodeFromString<SearchPage>(it).rows }

  suspend fun add(r: AddRequest): Outcome<AddResult> =
    send("POST", "/api/downloads", json.encodeToString(r)) { json.decodeFromString(it) }

  // Whether the daemon plays a download while it arrives, which is what offers Play now.
  suspend fun playbackSetting(): Outcome<PlaybackView> = get("/api/settings/playback") { json.decodeFromString(it) }

  suspend fun follow(r: FollowRequest): Outcome<Follow> =
    send("POST", "/api/follows", json.encodeToString(r)) { json.decodeFromString(it) }

  suspend fun unfollow(id: Double): Outcome<Unit> = delete("/api/follows/${id.toLong()}")

  suspend fun setFollow(id: Double, state: String): Outcome<Unit> =
    send("PATCH", "/api/follows/${id.toLong()}", buildJsonObject { put("state", state) }.toString()) {}

  // The daemon's push stream, as the web's EventSource: `status` carries the snapshot,
  // `library` the listing. Runs until the scope is cancelled; drops are retried with backoff.
  suspend fun events(onLibrary: (List<LibraryRow>) -> Unit, onStatus: (Snapshot) -> Unit, onOpen: () -> Unit) {
    var wait = 1000L
    while (true) {
      val base = base ?: return
      val token = accessToken() ?: return
      val req =
        Request.Builder()
          .url("$base/events")
          .header("Authorization", "Bearer $token")
          .header("Accept", "text/event-stream")
          .build()
      val closed = kotlinx.coroutines.CompletableDeferred<Unit>()
      val source =
        okhttp3.sse.EventSources.createFactory(
            http.newBuilder().readTimeout(0, java.util.concurrent.TimeUnit.MILLISECONDS).build(),
          )
          .newEventSource(
            req,
            object : okhttp3.sse.EventSourceListener() {
              override fun onOpen(eventSource: okhttp3.sse.EventSource, response: Response) {
                wait = 1000L
                onOpen()
              }

              override fun onEvent(eventSource: okhttp3.sse.EventSource, id: String?, type: String?, data: String) {
                when (type) {
                  "status" ->
                    runCatching { json.decodeFromString<Snapshot>(data) }
                      .onSuccess(onStatus)
                      .onFailure { Log.w("skoop", "status event unreadable", it) }
                  "library" ->
                    runCatching { json.decodeFromString<List<LibraryRow>>(data) }
                      .onSuccess(onLibrary)
                      .onFailure { Log.w("skoop", "library event unreadable", it) }
                }
              }

              override fun onClosed(eventSource: okhttp3.sse.EventSource) {
                closed.complete(Unit)
              }

              override fun onFailure(eventSource: okhttp3.sse.EventSource, t: Throwable?, response: Response?) {
                Log.w("skoop", "events lost (${response?.code ?: t?.message}); retrying in ${wait}ms")
                closed.complete(Unit)
              }
            },
          )
      try {
        closed.await()
      } finally {
        source.cancel()
      }
      kotlinx.coroutines.delay(wait)
      wait = (wait * 2).coerceAtMost(30_000L)
    }
  }

  // Raw bytes as the signed-in user (subtitle tracks, trickplay sheets).
  suspend fun bytes(path: String): Outcome<ByteArray> =
    withContext(Dispatchers.IO) {
      val base = base ?: return@withContext Outcome.Err("no daemon address")
      val token = accessToken() ?: return@withContext Outcome.Err("signed out", 401)
      val req = Request.Builder().url("$base$path").header("Authorization", "Bearer $token").build()
      try {
        http.newCall(req).execute().use {
          if (it.isSuccessful) Outcome.Ok(it.body.bytes())
          else Outcome.Err("${path.substringBefore('?')} answered ${it.code}", it.code)
        }
      } catch (_: IOException) {
        Outcome.Err("No answer from ${req.url.host}.")
      }
    }

  // Keeps the access token ahead of its expiry while something long runs (a film).
  suspend fun keepFresh() {
    accessToken()
  }

  private class Said(val ok: Boolean, val code: Int, val text: String, val url: HttpUrl)

  // Null when no whole answer came: a server that goes away halfway fails the reading, not the sending.
  private fun ask(req: Request, client: OkHttpClient = http): Said? =
    try {
      client.newCall(req).execute().use { Said(it.isSuccessful, it.code, it.body.string(), it.request.url) }
    } catch (_: IOException) {
      null
    }

  private inline fun <T> call(req: Request, onBody: (String) -> Outcome<T>): Outcome<T> {
    val said = ask(req) ?: return Outcome.Err("No answer from ${req.url.host}.")
    return if (!said.ok)
      Outcome.Err(errorMessage(said.text) ?: "${req.url.encodedPath} answered ${said.code}", said.code)
    else runCatching { onBody(said.text) }.getOrElse { e -> Outcome.Err("unreadable answer: ${e.message}") }
  }

  private fun errorMessage(text: String): String? = runCatching {
    json.decodeFromString<ApiError>(text).error.message
  }
    .getOrNull()

  @Serializable
  private data class ApiError(val error: Inner) {
    @Serializable data class Inner(val message: String)
  }

  companion object {
    const val CLIENT = "skoop-tv"
    const val DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"
    private const val KEY_BASE = "base"
    private const val KEY_ACCESS = "access"
    private const val KEY_REFRESH = "refresh"
    private const val KEY_UNTIL = "until"
    private const val KEY_USER = "user"
    private const val KEY_DEVICE = "device"
  }
}
