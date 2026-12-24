// tvprovider marks the columns and the builder setters it exists to expose as
// library-internal; Google's own TV reference apps suppress the same finding.
@file:SuppressLint("RestrictedApi")

package io.github.elsmr.skoop

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram
import io.github.elsmr.skoop.net.Daemon
import io.github.elsmr.skoop.net.continueWatching
import io.github.elsmr.skoop.net.targetKey
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.wire.LibraryRow
import io.github.elsmr.skoop.wire.WatchState
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The Android TV home's own Continue watching row, kept equal to the daemon's:
// a film started on the phone shows up on the box's home screen, and one the
// viewer removes there is hidden for every screen. Cards are keyed by
// `imdbId/key`, so a sync updates in place rather than reshuffling the row.
object WatchNext {
  private val PROJECTION =
    arrayOf(TvContractCompat.WatchNextPrograms._ID, TvContractCompat.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID)

  suspend fun sync(context: Context, daemon: Daemon, rows: List<LibraryRow>, watch: WatchState?) =
    withContext(Dispatchers.IO) {
      val resolver = context.contentResolver
      val wanted = continueWatching(rows, watch).mapNotNull { entry(it, watch, daemon) }.associateBy { it.first }
      val ours = mutableMapOf<String, Long>()
      // The provider only ever hands an app its own programs.
      runCatching {
        resolver.query(TvContractCompat.WatchNextPrograms.CONTENT_URI, PROJECTION, null, null, null)?.use { c ->
          while (c.moveToNext()) c.getString(1)?.let { ours[it] = c.getLong(0) }
        }
      }
      ours
        .filterKeys { it !in wanted }
        .values
        .forEach { runCatching { resolver.delete(TvContractCompat.buildWatchNextProgramUri(it), null, null) } }
      wanted.forEach { (id, pair) ->
        val values = pair.second.toContentValues()
        runCatching {
          val existing = ours[id]
          if (existing != null) resolver.update(TvContractCompat.buildWatchNextProgramUri(existing), values, null, null)
          else resolver.insert(TvContractCompat.WatchNextPrograms.CONTENT_URI, values)
        }
      }
    }

  // What the launcher needs to draw the card and open the player from it. The
  // launcher fetches the art itself, with no header to carry the bearer, so the
  // token rides in the query as it does for a Cast receiver.
  private fun entry(t: LibraryRow, watch: WatchState?, daemon: Daemon): Pair<String, WatchNextProgram>? {
    val key = targetKey(t, watch) ?: return null
    val row = watch?.rows?.firstOrNull { it.imdbId == t.imdbId && it.key == key }
    val partway = row != null && !row.watched && row.position > 0
    val touched =
      watch
        ?.rows
        ?.filter { it.imdbId == t.imdbId }
        ?.maxOfOrNull { it.updatedAt }
        ?.let { at -> runCatching { Instant.parse(at).toEpochMilli() }.getOrNull() } ?: System.currentTimeMillis()
    val art =
      (t.item?.thumb ?: t.item?.backdrop ?: t.item?.poster)?.let { path ->
        daemon.bearerNow()?.let { token ->
          Uri.parse(daemon.url(path)).buildUpon().appendQueryParameter("access_token", token).build()
        }
      }
    val episode = Regex("^S(\\d+)E(\\d+)$").find(key)
    val b =
      WatchNextProgram.Builder()
        .setType(
          if (t.kind == "movie") TvContractCompat.PreviewPrograms.TYPE_MOVIE
          else TvContractCompat.PreviewPrograms.TYPE_TV_EPISODE,
        )
        .setWatchNextType(
          if (partway) TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE
          else TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_NEXT,
        )
        .setLastEngagementTimeUtcMillis(touched)
        .setTitle(t.title)
        .setInternalProviderId("${t.imdbId}/$key")
        .setIntentUri(Uri.parse("skoop://play/${t.imdbId}/$key"))
        .setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_16_9)
    if (art != null) b.setPosterArtUri(art)
    if (episode != null) {
      b.setSeasonNumber(episode.groupValues[1].toInt())
      b.setEpisodeNumber(episode.groupValues[2].toInt())
    }
    val duration = row?.duration ?: t.item?.runtimeMin?.let { it * 60.0 }
    if (duration != null) b.setDurationMillis((duration * 1000).toInt())
    if (partway) b.setLastPlaybackPositionMillis((row.position * 1000).toInt())
    return "${t.imdbId}/$key" to b.build()
  }

  // The player the launcher's card asks for: `skoop://play/{imdbId}/{key}`.
  fun target(intent: Intent?): Pair<String, String>? {
    val u = intent?.data ?: return null
    if (u.scheme != "skoop" || u.host != "play") return null
    val parts = u.pathSegments
    return if (parts.size == 2) parts[0] to parts[1] else null
  }
}

// The viewer removed a card from the home screen's row: the daemon hides the
// title from Continue watching everywhere, and the next sync drops the program.
class WatchNextReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != TvContractCompat.ACTION_WATCH_NEXT_PROGRAM_BROWSABLE_DISABLED) return
    val id = intent.getLongExtra(TvContractCompat.EXTRA_WATCH_NEXT_PROGRAM_ID, -1)
    if (id < 0) return
    val provider =
      context.contentResolver
        .query(
          TvContractCompat.buildWatchNextProgramUri(id),
          arrayOf(TvContractCompat.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID),
          null,
          null,
          null,
        )
        ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: return
    val imdbId = provider.substringBefore('/')
    val app = context.applicationContext as Skoop
    val pending = goAsync()
    CoroutineScope(Dispatchers.IO).launch {
      runCatching {
        app.daemon.hideResume(imdbId)
        context.contentResolver.delete(TvContractCompat.buildWatchNextProgramUri(id), null, null)
      }
      pending.finish()
    }
  }
}
