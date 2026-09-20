package io.github.elsmr.skoop

import android.app.Application
import android.os.Build
import android.provider.Settings
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.PlayerSocket
import io.github.elsmr.skoop.player.probeCaps
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

class Skoop : Application(), SingletonImageLoader.Factory {
  val http: OkHttpClient by lazy {
    OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .build()
  }
  val daemon: Daemon by lazy { Daemon(getSharedPreferences("daemon", MODE_PRIVATE), http) }
  // How this TV introduces itself as a cast target: the name the owner gave it, and what it decodes.
  val socket: PlayerSocket by lazy {
    val caps = probeCaps(this)
    PlayerSocket(daemon, http, buildJsonObject {
      put("type", "hello")
      put("name", Settings.Global.getString(contentResolver, Settings.Global.DEVICE_NAME) ?: Build.MODEL)
      put("model", Build.MODEL)
      put("caps", buildJsonObject { put("codecs", buildJsonArray { caps.codecs.forEach { add(it) } }); put("hdr", caps.hdr) })
    })
  }

  // Posters and stills are guarded like the rest of the API; the loader
  // signs requests to the daemon with the session's bearer.
  override fun newImageLoader(context: PlatformContext): ImageLoader {
    val signed = http.newBuilder().addInterceptor { chain ->
      val req = chain.request()
      val base = daemon.base
      val token = daemon.bearerNow()
      if (base != null && token != null && req.url.toString().startsWith(base))
        chain.proceed(req.newBuilder().header("Authorization", "Bearer $token").build())
      else chain.proceed(req)
    }.build()
    return ImageLoader.Builder(context)
      .components { add(OkHttpNetworkFetcherFactory(callFactory = { signed })) }
      .crossfade(350)
      .build()
  }
}
