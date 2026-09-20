package dev.skoop.tv

import android.app.Application
import dev.skoop.tv.net.Daemon
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

class Skoop : Application() {
  val http: OkHttpClient by lazy {
    OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .build()
  }
  val daemon: Daemon by lazy { Daemon(getSharedPreferences("daemon", MODE_PRIVATE), http) }
}
