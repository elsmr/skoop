package io.github.elsmr.skoop.net

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

// A daemon seen on the LAN. `url` is where to connect: what the daemon
// advertised when a proxy fronts it, else its own address and port.
data class FoundDaemon(val name: String, val host: String, val url: String)

private const val SERVICE = "_skoop._tcp."

// The daemons announcing themselves on this network (cast/mdns.ts `advert`),
// as a list that grows and shrinks while collected. Android resolves one
// service at a time; a resolve that fails is simply not listed.
fun discoverDaemons(context: Context): Flow<List<FoundDaemon>> = callbackFlow {
  val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
  val found = linkedMapOf<String, FoundDaemon>()
  val queue = ArrayDeque<NsdServiceInfo>()
  var resolving = false
  // Callbacks arrive on the framework's threads, not one of ours.
  val lock = Any()

  fun resolveNext() {
    val next =
      synchronized(lock) {
        if (resolving) return
        queue.removeFirstOrNull()?.also { resolving = true }
      } ?: return
    @Suppress("DEPRECATION")
    nsd.resolveService(
      next,
      object : NsdManager.ResolveListener {
        override fun onResolveFailed(info: NsdServiceInfo, code: Int) {
          synchronized(lock) { resolving = false }
          resolveNext()
        }

        override fun onServiceResolved(info: NsdServiceInfo) {
          val host = info.host?.hostAddress
          if (host != null) {
            val txt = info.attributes.mapValues { it.value?.decodeToString() ?: "" }
            val name = txt["name"]?.takeIf { it.isNotBlank() } ?: info.serviceName
            val d = FoundDaemon(name, host, txt["url"]?.takeIf { it.isNotBlank() } ?: "http://$host:${info.port}")
            trySend(
              synchronized(lock) {
                found[info.serviceName] = d
                found.values.toList()
              }
            )
          }
          synchronized(lock) { resolving = false }
          resolveNext()
        }
      },
    )
  }

  val listener =
    object : NsdManager.DiscoveryListener {
      override fun onDiscoveryStarted(type: String) {}

      override fun onDiscoveryStopped(type: String) {}

      override fun onStartDiscoveryFailed(type: String, code: Int) {
        close()
      }

      override fun onStopDiscoveryFailed(type: String, code: Int) {}

      override fun onServiceFound(info: NsdServiceInfo) {
        synchronized(lock) { queue.addLast(info) }
        resolveNext()
      }

      override fun onServiceLost(info: NsdServiceInfo) {
        synchronized(lock) { if (found.remove(info.serviceName) != null) found.values.toList() else null }
          ?.let { trySend(it) }
      }
    }
  trySend(emptyList())
  nsd.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, listener)
  awaitClose { runCatching { nsd.stopServiceDiscovery(listener) } }
}
