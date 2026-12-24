package io.github.elsmr.skoop.net

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

// A daemon seen on the LAN. `url` is its address on this network, not the
// advertised origin: a proxy hostname may not resolve from the TV. `id` is the
// server's own; a daemon from before ids is keyed by its service name.
data class FoundDaemon(val id: String, val name: String, val url: String)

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

  // One server can be seen under two service names, e.g. its old instance
  // label still cached beside the new one; it is listed once.
  fun listed() = found.values.distinctBy { it.id }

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
            val id = txt["id"]?.takeIf { it.isNotBlank() } ?: info.serviceName
            val d = FoundDaemon(id, name, "http://$host:${info.port}")
            trySend(
              synchronized(lock) {
                found[info.serviceName] = d
                listed()
              },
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
        synchronized(lock) { if (found.remove(info.serviceName) != null) listed() else null }?.let { trySend(it) }
      }
    }
  trySend(emptyList())
  nsd.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, listener)
  awaitClose { runCatching { nsd.stopServiceDiscovery(listener) } }
}
