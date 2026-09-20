package io.github.elsmr.skoop

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.google.android.gms.cast.tv.CastReceiverContext
import io.github.elsmr.skoop.cast.Receiver
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.player.probeCaps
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
  // The Cast stack may start this process for a sender's LAUNCH; the receiver
  // must be listening before that sender connects and before any activity is up.
  lateinit var receiver: Receiver

  override fun onCreate() {
    super.onCreate()
    CastReceiverContext.initInstance(this)
    receiver = Receiver(this, probeCaps(this))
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
