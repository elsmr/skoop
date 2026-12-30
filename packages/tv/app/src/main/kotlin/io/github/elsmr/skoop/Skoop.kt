package io.github.elsmr.skoop

import android.app.Application
import android.util.Log
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.google.android.gms.cast.tv.CastReceiverContext
import io.github.elsmr.skoop.cast.Receiver
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.Live
import io.github.elsmr.skoop.player.probeCaps
import io.github.elsmr.skoop.wire.Device
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okio.Path.Companion.toOkioPath

class Skoop : Application(), SingletonImageLoader.Factory {
  // Every daemon call in logcat (tag skoop), with the trace id the daemon logged it under.
  // Release builds strip android.util.Log entirely (proguard-rules.pro).
  val http: OkHttpClient by lazy {
    OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      // The daemon redirects none of these, and what does may send the tokens to another host.
      .followRedirects(false)
      .addInterceptor { chain ->
        val req = chain.request()
        val start = System.nanoTime()
        val what = "${req.method} ${req.url.encodedPath}"
        try {
          chain.proceed(req).also { res ->
            val ms = (System.nanoTime() - start) / 1_000_000
            val line = "$what ${res.code} ${ms}ms trace=${res.header("X-Trace-Id") ?: "-"}"
            if (res.isSuccessful) Log.d(TAG, line) else Log.w(TAG, line)
          }
        } catch (e: java.io.IOException) {
          Log.w(TAG, "$what failed: ${e.message}")
          throw e
        }
      }
      .build()
  }
  val daemon: Daemon by lazy { Daemon(getSharedPreferences("daemon", MODE_PRIVATE), http) }
  val live: Live by lazy { Live(daemon) }
  // How this box introduces itself: the name its owner gave it in Android's setup, else the maker's model.
  val device: Device
    get() =
      Device(
        // Survives a reinstall (it is per signing key, user and device), so signing in again
        // replaces this box's old session instead of listing a second one.
        id =
          android.provider.Settings.Secure.getString(contentResolver, android.provider.Settings.Secure.ANDROID_ID)
            ?.takeIf { it.isNotBlank() } ?: daemon.deviceId,
        name =
          android.provider.Settings.Global.getString(contentResolver, android.provider.Settings.Global.DEVICE_NAME)
            ?.takeIf { it.isNotBlank() } ?: android.os.Build.MODEL,
        model =
          listOf(android.os.Build.MANUFACTURER, android.os.Build.MODEL)
            .filter { it.isNotBlank() }
            .distinct()
            .joinToString(" "),
      )

  // The Cast stack may start this process for a sender's LAUNCH; the receiver
  // must be listening before that sender connects and before any activity is up.
  lateinit var receiver: Receiver

  companion object {
    const val TAG = "skoop"
  }

  override fun onCreate() {
    super.onCreate()
    CastReceiverContext.initInstance(this)
    receiver = Receiver(this, probeCaps(this))
  }

  // Posters and stills are guarded like the rest of the API; the loader
  // signs requests to the daemon with the session's bearer. It asks for the
  // provider's original rather than the daemon's AVIF: Android decodes AVIF
  // through a MediaCodec session per image, hundreds of milliseconds each.
  override fun newImageLoader(context: PlatformContext): ImageLoader {
    val signed =
      http
        .newBuilder()
        .addInterceptor { chain ->
          val req = chain.request()
          val base = daemon.base
          val token = daemon.bearerNow()
          if (base != null && token != null && req.url.toString().startsWith(base))
            chain.proceed(
              req
                .newBuilder()
                .header("Authorization", "Bearer $token")
                .header("Accept", "image/webp,image/jpeg,image/png")
                .build(),
            )
          else chain.proceed(req)
        }
        .build()
    // Coil keys its disk cache by URL alone, so the AVIFs an earlier install
    // cached under Coil's default directory would be decoded for a year.
    Thread { context.cacheDir.resolve("image_cache").deleteRecursively() }.start()
    return ImageLoader.Builder(context)
      .components { add(OkHttpNetworkFetcherFactory(callFactory = { signed })) }
      .diskCache { DiskCache.Builder().directory(context.cacheDir.resolve("images").toOkioPath()).build() }
      .crossfade(350)
      .build()
  }
}
