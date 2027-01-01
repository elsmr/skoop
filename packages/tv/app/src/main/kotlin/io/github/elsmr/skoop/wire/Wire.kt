// Generated from @skoop/contract by `bun run schema`; change the contract, not this file.
@file:OptIn(ExperimentalSerializationApi::class)

package io.github.elsmr.skoop.wire

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

const val API_LEVEL = 1

@Serializable
data class AddRequest(
  val imdbId: String,
  val seasons: List<Int>? = null,
  val episode: Int? = null,
  val replace: Boolean? = null,
  val quality: String? = null,
  val client: String? = null,
  val release: String? = null,
  val force: Boolean? = null,
  val stream: Boolean? = null,
)

@Serializable data class AddResultSkipped(val want: String, val reason: String)

@Serializable
data class AddResult(
  val downloads: List<Download>,
  val skipped: List<AddResultSkipped>,
  val notes: List<String>,
)

@Serializable
data class ApiErrorError(
  val scope: String,
  val message: String,
  val code: String? = null,
  val params: Map<String, JsonElement>? = null,
  val trace: String? = null,
)

@Serializable data class ApiError(val error: ApiErrorError)

@Serializable
data class AppGrantView(
  val client: String,
  val name: String? = null,
  val verified: Boolean,
  val resources: List<String>,
  val scopes: List<String>,
  val grantedAt: String,
  val lastUsed: String,
)

@Serializable data class AppQuery(val client: String)

@Serializable
data class Candidates(
  val quality: String,
  val candidates: List<Scored>,
  val outcomes: List<SearchOutcome>,
  val reason: String? = null,
  val free: Double? = null,
  val keep: Double,
)

@Serializable data class CandidatesQuery(val season: Int? = null, val episode: Int? = null, val quality: String? = null)

@Serializable data class Ratings(val imdb: Double? = null, val rottenTomatoes: Double? = null, val tmdb: Double? = null)

@Serializable
data class CardTitle(
  val imdbId: String,
  val kind: String,
  val title: String,
  val year: Int? = null,
  val poster: String? = null,
  val thumb: String? = null,
  val backdrop: String? = null,
  val runtimeMin: Int? = null,
  val status: String? = null,
  val ratings: Ratings? = null,
  val genres: List<String>? = null,
  val language: String? = null,
  val cast: List<String>? = null,
  val directors: List<String>? = null,
)

@Serializable data class CastCaps(val codecs: List<String>, val hdr: Boolean, val direct: Boolean? = null)

@Serializable
@JsonClassDiscriminator("type")
sealed interface CastCommand {
  @Serializable @SerialName("play") data object Play : CastCommand

  @Serializable @SerialName("pause") data object Pause : CastCommand

  @Serializable @SerialName("stop") data object Stop : CastCommand

  @Serializable @SerialName("seek") data class Seek(val seconds: Double) : CastCommand

  @Serializable
  @SerialName("subtitles")
  data class Subtitles(
    val subtitle: String? = null,
    val offset: Double? = null,
    val style: Map<String, JsonElement>? = null,
    val styleHdr: Map<String, JsonElement>? = null,
  ) : CastCommand
}

@Serializable
data class CastDevice(
  val id: String,
  val name: String,
  val model: String,
  val caps: CastCaps? = null,
  val subtitles: CastStyle? = null,
)

@Serializable
data class CastLoad(
  val path: String,
  val start: Double? = null,
  val title: String? = null,
  val label: String? = null,
  val subtitle: String? = null,
  val offset: Double? = null,
  val style: Map<String, JsonElement>? = null,
  val styleHdr: Map<String, JsonElement>? = null,
)

@Serializable
data class CastSession(
  val device: String,
  val state: String,
  val path: String,
  val time: Double,
  val at: String,
  val duration: Double? = null,
  val reason: String? = null,
  val subtitle: String? = null,
)

@Serializable data class CastState(val devices: List<CastDevice>, val sessions: List<CastSession>)

@Serializable data class CastStyle(val style: Map<String, JsonElement>, val styleHdr: Map<String, JsonElement>)

@Serializable
data class CastSubtitles(
  val subtitle: String? = null,
  val offset: Double? = null,
  val style: Map<String, JsonElement>? = null,
  val styleHdr: Map<String, JsonElement>? = null,
)

@Serializable
data class Check(
  val name: String,
  val ok: JsonElement,
  val detail: String? = null,
  val group: String? = null,
  val required: Boolean? = null,
  val code: String? = null,
  val params: Map<String, JsonElement>? = null,
)

@Serializable data class Claim(val token: String, val name: String, val password: String)

@Serializable
data class Client(
  val url: String,
  val user: String? = null,
  val pass: String? = null,
  val download_dir: String? = null,
)

@Serializable
data class ClientRegistration(
  val redirect_uris: List<String>,
  val token_endpoint_auth_method: JsonElement? = null,
  val grant_types: List<String>? = null,
  val response_types: List<String>? = null,
  val client_name: String? = null,
  val client_uri: String? = null,
  val logo_uri: String? = null,
)

@Serializable
data class ClientsOverlay(
  val kind: String,
  val url: String,
  val user: String? = null,
  val pass: String? = null,
  val download_dir: String? = null,
)

@Serializable
data class ClientsRequest(
  val kind: String,
  val url: String,
  val user: String? = null,
  val pass: String? = null,
  val download_dir: String? = null,
)

@Serializable
data class External(
  val kind: String,
  val url: String,
  val user: String? = null,
  val pass: String? = null,
  val download_dir: String? = null,
  val pass_saved: Boolean? = null,
)

@Serializable data class ClientsView(val source: String, val external: External? = null)

@Serializable data class ConsentDecision(val request: String, val approve: Boolean, val scopes: List<String>? = null)

@Serializable data class ConsentRedirect(val redirect: String)

@Serializable data class Group(val name: String, val scopes: List<String>)

@Serializable
data class ConsentView(
  val name: String,
  val verified: Boolean,
  val clientHost: String,
  val redirectHost: String,
  val loopback: Boolean,
  val scopes: List<String>,
  val groups: List<Group>,
  val resources: List<String>,
)

@Serializable data class Cat(val movie: String? = null, val series: String? = null)

@Serializable
data class CustomIndexerSchema(
  val url: String,
  val format: String,
  val kinds: List<String>? = null,
  val cat: Cat? = null,
  val trackers: List<String>? = null,
  val items: String? = null,
  val title: String? = null,
  val hash: String? = null,
  val magnet: String? = null,
  val link: String? = null,
  val size: String? = null,
  val seeders: String? = null,
)

@Serializable data class Deleted(val folders: List<String>, val abandoned: Double)

@Serializable data class Device(val id: String, val name: String, val model: String? = null)

@Serializable data class DeviceAsk(val code: String, val device: Device? = null)

@Serializable data class DeviceDecision(val code: String, val approve: Boolean, val name: String? = null)

@Serializable data class DeviceSessionView(val family: String, val device: Device? = null, val lastActive: String)

@Serializable data class DeviceView(val client: String, val code: String, val device: Device? = null)

@Serializable data class DirsQuery(val path: String)

@Serializable data class DirsView(val exists: Boolean, val dirs: List<String>)

@Serializable
data class Download(
  val id: Double,
  val imdbId: String,
  val episodeKey: String? = null,
  val state: String,
  val release: Release,
  val client: String,
  val clientId: String,
  val paths: List<String>,
  val progressBytes: Double,
  val progressAt: String? = null,
  val downloadDir: String? = null,
  val createdAt: String,
  val updatedAt: String,
)

@Serializable
data class Quality(
  val resolution: String? = null,
  val source: String? = null,
  val codec: String? = null,
  val hdr: String,
)

@Serializable
data class DownloadDetail(
  val id: Double,
  val imdbId: String,
  val episodeKey: String? = null,
  val state: String,
  val release: Release,
  val client: String,
  val clientId: String,
  val paths: List<String>,
  val progressBytes: Double,
  val progressAt: String? = null,
  val downloadDir: String? = null,
  val createdAt: String,
  val updatedAt: String,
  val reason: String? = null,
  val quality: Quality,
  val stream: Boolean? = null,
  val item: MediaItem? = null,
  val torrent: Torrent? = null,
  val subs: List<Enrichment>,
  val events: List<Event>,
  val swarm: Swarm? = null,
  val reannounce: Boolean? = null,
  val addPeer: Boolean? = null,
)

@Serializable
data class DownloadFile(
  val key: String? = null,
  val bytes: Double,
  val doneBytes: Double,
  val name: String,
)

@Serializable data class DownloadPage(val rows: List<DownloadRow>, val total: Int)

@Serializable
data class DownloadRowRelease(
  val indexer: String,
  val title: String,
  val sizeBytes: Double? = null,
  val seeders: Double? = null,
  val url: String? = null,
  val infoHash: String? = null,
)

@Serializable
data class DownloadRowTorrent(
  val clientId: String,
  val name: String,
  val hash: String,
  val progress: Double,
  val rateDown: Double? = null,
  val sizeBytes: Double? = null,
  val ratio: Double,
  val downloaded: Boolean,
  val seeded: Boolean,
  val paused: Boolean? = null,
  val queued: Boolean? = null,
  val driveGone: Boolean? = null,
  val downloadDir: String,
  val files: List<DownloadFile>,
)

@Serializable
data class DownloadRow(
  val id: Double,
  val imdbId: String,
  val episodeKey: String? = null,
  val state: String,
  val release: DownloadRowRelease,
  val client: String,
  val clientId: String,
  val paths: List<String>,
  val progressBytes: Double,
  val progressAt: String? = null,
  val downloadDir: String? = null,
  val createdAt: String,
  val updatedAt: String,
  val reason: String? = null,
  val quality: Quality,
  val stream: Boolean? = null,
  val item: CardTitle? = null,
  val torrent: DownloadRowTorrent? = null,
  val subs: SubsSummary,
)

@Serializable data class DownloadsQuery(val limit: Int? = null, val offset: Int? = null, val state: String? = null)

@Serializable data class Enriched(val run: RunView? = null, val queued: Double, val skipped: List<Skipped>)

@Serializable
data class Enrichment(
  val id: Double,
  val downloadId: Double? = null,
  val runId: Double,
  val enricher: String,
  val path: String,
  val originalName: String,
  val releaseName: String,
  val imdbId: String,
  val episodeKey: String? = null,
  val state: String,
  val attempts: Double,
  val nextAt: String,
  val lastError: String? = null,
  val durationMs: Double? = null,
  val createdAt: String,
  val updatedAt: String,
)

@Serializable
data class EnrichmentRun(
  val id: Double,
  val kind: String,
  val label: String,
  val downloadId: Double? = null,
  val createdAt: String,
)

@Serializable
data class EnrichRequest(
  val dirs: List<String>? = null,
  val downloadId: Int? = null,
  val only: List<String>? = null,
  val force: Boolean? = null,
)

@Serializable
data class Episode(
  val season: Int,
  val episode: Int,
  val title: String? = null,
  val aired: String? = null,
  val runtimeMin: Int? = null,
  val still: String? = null,
  val rating: Double? = null,
  val overview: String? = null,
)

@Serializable data class EpisodeDeleted(val removed: List<String>)

@Serializable
data class EpisodeStats(
  val aired: Int,
  val owned: Int,
  val seasons: Int,
  val latestAired: String? = null,
  val firstOwned: String? = null,
)

@Serializable
data class EpisodeView(
  val season: Int,
  val episode: Int,
  val title: String? = null,
  val aired: String? = null,
  val runtimeMin: Int? = null,
  val still: String? = null,
  val rating: Double? = null,
  val overview: String? = null,
  val key: String,
  val owned: Boolean,
  val active: Boolean,
  val progress: Double? = null,
)

@Serializable
data class Event(
  val id: Double,
  val ts: String,
  val downloadId: Double? = null,
  val type: String,
  val payload: Map<String, JsonElement>,
)

@Serializable
data class Follow(
  val id: Double,
  val imdbId: String,
  val scope: String,
  val since: String? = null,
  val quality: String? = null,
  val client: String? = null,
  val state: String,
  val skip: List<Int>,
  val releasableAt: String? = null,
  val nextAt: String,
  val wantingSince: String? = null,
  val lastCheckedAt: String? = null,
  val lastFoundAt: String? = null,
  val lastError: String? = null,
  val createdAt: String,
  val updatedAt: String,
)

@Serializable data class FollowCheck(val ids: List<Int>? = null)

@Serializable data class FollowPage(val rows: List<Follow>, val total: Int)

@Serializable
data class FollowRequest(
  val imdbId: String,
  val scope: String,
  val quality: String? = null,
  val client: String? = null,
)

@Serializable data class FollowResult(val follow: Follow, val downloads: List<Download>, val notes: List<String>)

@Serializable data class FollowUpdate(val state: String, val skip: List<Int>? = null)

@Serializable
data class Grant(
  val access_token: String,
  val expires_in: Double,
  val refresh_token: String? = null,
  val scope: String,
)

@Serializable data class LastPass(val at: String, val reason: String, val active: Double)

@Serializable
data class LastHook(
  val at: String,
  val client: String,
  val torrent: String,
  val event: String,
  val download: Double? = null,
)

@Serializable
data class Health(
  val apiLevel: Int? = null,
  val pid: Double,
  val startedAt: String,
  val lastPass: LastPass? = null,
  val lastHook: LastHook? = null,
  val hooks: Double,
  val watching: List<String>,
)

@Serializable data class HealthReport(val instance: Instance, val checks: List<Check>, val at: String)

@Serializable
data class HlsQuery(
  val s: String? = null,
  val audio: String? = null,
  val aac: String? = null,
  val access_token: String? = null,
  val sub: String? = null,
  val notext: String? = null,
  val traceparent: String? = null,
)

@Serializable data class IndexerEntry(val name: String, val source: String, val enabled: Boolean, val spec: IndexerSpec)

@Serializable data class IndexerExport(val lines: List<String>)

@Serializable data class IndexerImport(val lines: List<String>)

@Serializable
data class IndexerImported(
  val check: Check,
  val indexer: IndexerView? = null,
  val spec: IndexerSpec? = null,
)

@Serializable data class IndexerPatch(val enabled: Boolean? = null, val spec: IndexerSpec? = null)

@Serializable data class IndexerSave(val name: String, val spec: IndexerSpec, val enabled: Boolean? = null)

@Serializable
@JsonClassDiscriminator("kind")
sealed interface IndexerSpec {
  @Serializable
  @SerialName("custom")
  data class Custom(
    val url: String,
    val format: String,
    val kinds: List<String>? = null,
    val cat: Cat? = null,
    val trackers: List<String>? = null,
    val items: String? = null,
    val title: String? = null,
    val hash: String? = null,
    val magnet: String? = null,
    val link: String? = null,
    val size: String? = null,
    val seeders: String? = null,
  ) : IndexerSpec

  @Serializable @SerialName("torznab") data class Torznab(val url: String, val api_key: String) : IndexerSpec
}

@Serializable data class IndexerTest(val name: String, val spec: IndexerSpec? = null)

@Serializable
data class IndexerView(
  val name: String,
  val source: String,
  val enabled: Boolean,
  val spec: IndexerSpec,
  val check: Check? = null,
)

@Serializable
data class Indexing(
  val imdbId: String,
  val episodeKey: String? = null,
  val name: String,
  val state: String,
  val ratio: Double? = null,
  val error: String? = null,
)

@Serializable
data class Instance(
  val version: String,
  val webVersion: String,
  val pid: Double,
  val startedAt: String,
  val listen: String,
  val dbFile: String,
)

@Serializable data class Season(val season: Int, val episodes: List<EpisodeView>)

@Serializable data class Option(val id: String, val label: String)

@Serializable data class Profiles(val options: List<Option>, val default: String)

@Serializable
data class ItemDetail(
  val item: MediaItem,
  val owned: Boolean,
  val seasons: List<Season>,
  val profiles: Profiles,
)

@Serializable
data class Keyframes(
  val offset: Double,
  val times: List<Double>,
  val positions: List<Double>? = null,
  val size: Double,
  val mtimeMs: Double,
)

@Serializable
data class LibraryEntry(
  val imdbId: String,
  val kind: String,
  val folder: String,
  val addedAt: String? = null,
)

@Serializable data class LibraryFolder(val path: String, val usable: Boolean, val free: Double? = null)

@Serializable data class LibraryOverlay(val movies: List<String>? = null, val series: List<String>? = null)

@Serializable data class LibraryPage(val rows: List<LibraryRow>, val total: Int)

@Serializable
data class LibraryRoots(
  val paths: List<String>,
  val source: String,
  val folders: List<LibraryFolder>? = null,
)

@Serializable
data class LibraryRow(
  val imdbId: String,
  val kind: String,
  val folder: String,
  val addedAt: String? = null,
  val item: CardTitle? = null,
  val subs: SubsSummary? = null,
  val indexing: Double? = null,
  val media: MediaSummary? = null,
  val episodes: EpisodeStats? = null,
  val extras: Double? = null,
)

@Serializable data class LibraryView(val movies: LibraryRoots, val series: LibraryRoots)

@Serializable data class Login(val name: String, val password: String)

@Serializable data class Me(val name: String, val role: String)

@Serializable data class Trickplay(val interval: Double, val cols: Int, val rows: Int)

@Serializable data class Downloading(val downloaded: Double, val ready: Boolean)

@Serializable
data class MediaFile(
  val key: String,
  val name: String,
  val container: String,
  val size: Long,
  val duration: Double? = null,
  val probed: Boolean,
  val indexed: Boolean,
  val offset: Double? = null,
  val video: Stream? = null,
  val audio: List<Stream>,
  val subtitles: List<SubtitleTrack>,
  val trickplay: Trickplay? = null,
  val skips: List<Skip>,
  val downloading: Downloading? = null,
)

@Serializable data class MediaInfo(val duration: Double? = null, val streams: List<Stream>)

@Serializable data class Ids(val tmdb: Double? = null, val tvdb: Double? = null, val tvmaze: Double? = null)

@Serializable
data class Released(
  val theatrical: String? = null,
  val digital: String? = null,
  val physical: String? = null,
)

@Serializable
data class MediaItem(
  val imdbId: String,
  val kind: String,
  val title: String,
  val year: Int? = null,
  val runtimeMin: Int? = null,
  val ids: Ids,
  val overview: String? = null,
  val tagline: String? = null,
  val poster: String? = null,
  val backdrop: String? = null,
  val thumb: String? = null,
  val genres: List<String>? = null,
  val language: String? = null,
  val cast: List<String>? = null,
  val directors: List<String>? = null,
  val ratings: Ratings? = null,
  val status: String? = null,
  val released: Released? = null,
)

@Serializable
data class MediaSummary(
  val files: Int,
  val probed: Double,
  val sizeBytes: Double,
  val resolution: String? = null,
  val hdr: Boolean,
  val dv: Boolean,
  val video: List<String>,
  val audio: List<String>,
  val dolby: Boolean,
  val subs: String,
)

@Serializable data class NewUser(val name: String, val role: String, val password: String)

@Serializable data class User(val name: String, val role: String)

@Serializable data class OAuthStatus(val claimable: Boolean, val user: User? = null, val provider: String? = null)

@Serializable data class OrganizeAccepted(val path: String, val imdbId: String? = null)

@Serializable
data class OrganizeApplied(
  val path: String,
  val item: MediaItem? = null,
  val moves: List<OrganizeAppliedMove>,
  val swept: Boolean,
)

@Serializable data class OrganizeAppliedMove(val src: String, val dst: String, val strategy: String)

@Serializable data class OrganizeEntry(val root: String, val kind: String, val path: String, val files: List<String>)

@Serializable data class OrganizeFailed(val path: String, val failure: String)

@Serializable data class OrganizeMatch(val score: Double, val reasons: List<String>)

@Serializable data class OrganizeMove(val src: String, val dst: String)

@Serializable data class OrganizeProgress(val done: Int, val total: Int, val path: String, val failure: String? = null)

@Serializable
data class OrganizeProposal(
  val entry: OrganizeEntry,
  val guess: String,
  val item: MediaItem? = null,
  val candidates: List<MediaItem>,
  val best: OrganizeMatch? = null,
  val moves: List<OrganizeMove>,
  val conflicts: List<OrganizeMove>,
  val skipped: List<OrganizeSkippedFile>,
  val verified: Boolean,
  val note: String? = null,
)

@Serializable data class OrganizeQuery(val kind: String? = null, val root: String? = null)

@Serializable data class OrganizeRequest(val entries: List<OrganizeAccepted>)

@Serializable
data class OrganizeResult(
  val applied: List<OrganizeApplied>,
  val failed: List<OrganizeFailed>,
  val skipped: List<OrganizeSkipped>,
)

@Serializable data class OrganizeSkipped(val path: String, val reason: String)

@Serializable data class OrganizeSkippedFile(val file: String, val reason: String)

@Serializable data class PageQuery(val limit: Int? = null, val offset: Int? = null)

@Serializable
data class Parsed(
  val type: String,
  val title: String,
  val year: Double? = null,
  val season: Double? = null,
  val episodes: List<Double>,
  val resolution: String? = null,
  val source: String? = null,
  val codec: String? = null,
  val hdr: String,
  val audio: List<String>,
  val proper: Boolean,
  val group: String? = null,
)

@Serializable data class PauseRequest(val paused: Boolean)

@Serializable data class PeerRequest(val addr: String)

@Serializable data class Pending(val imdbId: String, val name: String, val enricher: String)

@Serializable
data class PlaybackEvent(
  val event: String,
  val source: String,
  val position: Double? = null,
  val ms: Double? = null,
  val code: String? = null,
  val message: String? = null,
  val video: String? = null,
  val audio: String? = null,
  val decoder: String? = null,
)

@Serializable data class PlaybackOverlay(val stream_while_downloading: Boolean)

@Serializable data class PlaybackView(val streamWhileDownloading: Boolean, val source: String)

@Serializable data class PlayLink(val player: String, val url: String)

@Serializable
data class PrefsPatch(
  val languages: List<String>? = null,
  val audio: List<String>? = null,
  val sdh: Boolean? = null,
  val ratings: List<String>? = null,
)

@Serializable data class Bitrate(val min: Double? = null, val max: Double? = null)

@Serializable
data class ProfileLayer(
  val label: String? = null,
  val base: String? = null,
  val resolutions: List<String>? = null,
  val hdr: List<String>? = null,
  val sources: List<String>? = null,
  val codecs: List<String>? = null,
  val audio: List<String>? = null,
  val reject: List<String>? = null,
  val min_seeders: Double? = null,
  val bitrate: Map<String, Bitrate>? = null,
  val mb_per_min: JsonElement? = null,
)

@Serializable data class Linked(val `as`: String? = null)

@Serializable
data class ProviderLink(
  val provider: String? = null,
  val linked: Linked? = null,
  val password: Boolean,
  val roleFromGroups: Boolean,
  val managed: Boolean,
)

@Serializable data class ProviderLinkAsk(val password: String? = null)

@Serializable data class QualityOverlay(val profile: String? = null, val profiles: Map<String, ProfileLayer>)

@Serializable data class Default(val name: String, val source: String)

@Serializable
data class Profile(
  val id: String,
  val label: String,
  val source: String,
  val builtin: Boolean,
  val layer: ProfileLayer? = null,
  val rules: ProfileLayer? = null,
)

@Serializable data class QualityView(val default: Default, val profiles: List<Profile>, val over: List<String>)

@Serializable
data class ReceiverSubtitles(
  val track: ReceiverTrack? = null,
  val offset: Double? = null,
  val style: Map<String, JsonElement>? = null,
  val styleHdr: Map<String, JsonElement>? = null,
  val hdr: Boolean? = null,
)

@Serializable data class ReceiverTrack(val url: String, val codec: String? = null, val embedded: Boolean)

@Serializable
data class Release(
  val indexer: String,
  val title: String,
  val sizeBytes: Double? = null,
  val seeders: Double? = null,
  val magnet: String? = null,
  val url: String? = null,
  val infoHash: String? = null,
)

@Serializable data class Running(val enricher: String, val name: String, val ratio: Double? = null)

@Serializable data class Failure(val enricher: String, val name: String, val error: String? = null)

@Serializable
data class RunView(
  val id: Double,
  val kind: String,
  val label: String,
  val downloadId: Double? = null,
  val createdAt: String,
  val updatedAt: String,
  val total: Double,
  val done: Double,
  val failed: Double,
  val pending: Double,
  val waiting: Double,
  val running: List<Running>,
  val failures: List<Failure>,
  val etaMs: Double? = null,
)

@Serializable
data class Scored(
  val release: Release,
  val parsed: Parsed,
  val score: Double,
  val mbps: Double? = null,
  val rejected: String? = null,
  val reasons: List<String>,
)

@Serializable
data class SearchHit(
  val imdbId: String,
  val kind: String,
  val title: String,
  val year: Int? = null,
  val runtimeMin: Int? = null,
  val overview: String? = null,
  val poster: String? = null,
  val backdrop: String? = null,
  val thumb: String? = null,
  val genres: List<String>? = null,
  val language: String? = null,
  val ratings: Ratings? = null,
  val status: String? = null,
  val released: Released? = null,
  val inLibrary: Boolean,
)

@Serializable data class SearchOutcome(val indexer: String, val releases: Double, val error: String? = null)

@Serializable data class SearchPage(val rows: List<SearchHit>, val total: Int)

@Serializable
data class SearchQuery(
  val q: String,
  val kind: String? = null,
  val limit: Int? = null,
  val offset: Int? = null,
)

@Serializable data class SeasonDeleted(val removed: List<String>, val abandoned: Double, val skipped: Double)

@Serializable data class SettingsView(val settings: List<SettingView>)

@Serializable
data class SettingView(
  val key: String,
  val value: JsonElement? = null,
  val default: JsonElement? = null,
  val source: String,
  val locked: Boolean,
  val where: String? = null,
  val secret: Boolean,
  val set: Boolean,
  val restart: Boolean,
  val pending: Boolean,
)

@Serializable
data class Skip(
  val kind: String,
  val start: Double,
  val end: Double? = null,
  val source: String,
  val confirmed: Boolean,
)

@Serializable data class Skipped(val path: String, val reason: String)

@Serializable data class Skips(val skips: List<Skip>, val size: Double, val mtimeMs: Double)

@Serializable
data class Snapshot(
  val daemon: Health,
  val version: String? = null,
  val seedRatio: Double,
  val downloads: List<DownloadRow>,
  val follows: List<Follow>,
  val players: List<String>,
  val languages: List<String>,
  val sdh: Boolean,
  val enrichers: List<String>,
  val indexing: List<Indexing>,
  val pending: List<Pending>,
  val runs: List<RunView>,
)

@Serializable
@JsonClassDiscriminator("event")
sealed interface SseEvent {
  @Serializable @SerialName("status") data class Status(val data: Snapshot) : SseEvent

  @Serializable @SerialName("library") data class Library(val data: List<LibraryRow>) : SseEvent

  @Serializable @SerialName("cast") data class Cast(val data: CastState) : SseEvent

  @Serializable @SerialName("organize") data class Organize(val data: OrganizeProgress) : SseEvent
}

@Serializable data class Dv(val profile: Double, val compat: Double)

@Serializable
data class Stream(
  val index: Int,
  val type: String,
  val codec: String,
  val profile: String? = null,
  val level: Double? = null,
  val pixFmt: String? = null,
  val width: Int? = null,
  val height: Int? = null,
  val hdr: String? = null,
  val dv: Dv? = null,
  val channels: Int? = null,
  val lang: String? = null,
  val title: String? = null,
  val default: Boolean,
  val forced: Boolean,
  val sdh: Boolean? = null,
)

@Serializable data class SubsSummary(val done: Double, val pending: Double, val failed: Double)

@Serializable data class SubtitleNudge(val seconds: Double)

@Serializable data class Timing(val offset: Double, val rate: Double, val manual: Double? = null)

@Serializable
data class SubtitleTrack(
  val id: String,
  val source: String,
  val codec: String,
  val lang: String? = null,
  val title: String? = null,
  val forced: Boolean,
  val sdh: Boolean,
  val timing: Timing? = null,
)

@Serializable data class SwapRequest(val release: String? = null, val force: Boolean? = null)

@Serializable
data class Peer(
  val addr: String,
  val client: String? = null,
  val downloadedBytes: Double? = null,
  val rateDown: Double? = null,
  val rateUp: Double? = null,
  val progress: Double? = null,
)

@Serializable data class Tracker(val url: String, val status: String? = null, val peers: Double? = null)

@Serializable data class Swarm(val peers: List<Peer>, val trackers: List<Tracker>)

@Serializable data class TelemetryView(val export: Boolean, val resource: Map<String, String>)

@Serializable data class TimeWindow(val from: String? = null, val to: String? = null)

@Serializable
data class Torrent(
  val clientId: String,
  val name: String,
  val hash: String,
  val progress: Double,
  val rateDown: Double? = null,
  val sizeBytes: Double? = null,
  val ratio: Double,
  val downloaded: Boolean,
  val seeded: Boolean,
  val paused: Boolean? = null,
  val queued: Boolean? = null,
  val driveGone: Boolean? = null,
  val downloadDir: String,
  val files: List<TorrentFile>,
)

@Serializable
data class TorrentFile(
  val path: String,
  val bytes: Double,
  val doneBytes: Double,
  val key: String? = null,
  val movedTo: String? = null,
)

@Serializable data class TorznabIndexerSchema(val url: String, val api_key: String)

@Serializable data class TrackersRequest(val trackers: List<String>)

@Serializable data class TrackersView(val trackers: List<String>, val source: String)

@Serializable
data class UserPatch(
  val name: String? = null,
  val role: String? = null,
  val password: String? = null,
  val active: Boolean? = null,
)

@Serializable
data class UserPrefs(
  val languages: List<String>? = null,
  val audio: List<String>? = null,
  val sdh: Boolean? = null,
  val ratings: List<String>? = null,
)

@Serializable
data class UserView(
  val id: Double,
  val name: String,
  val role: String,
  val createdAt: String,
  val provider: String? = null,
  val roleFromGroups: String? = null,
  val roleUpTo: String? = null,
  val active: Boolean,
  val activeFrom: String? = null,
  val managed: Boolean? = null,
)

@Serializable
data class WatchState(
  val rows: List<WatchView>,
  val next: Map<String, String>,
  val hidden: Map<String, String>,
  val resume: List<String>,
)

@Serializable
data class WatchView(
  val imdbId: String,
  val key: String,
  val position: Double,
  val duration: Double? = null,
  val watched: Boolean,
  val updatedAt: String,
)
