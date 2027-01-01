use napi_derive::napi;

#[napi(object)]
#[derive(Default)]
pub struct RqbitAddTorrentOptions {
    pub output_folder: Option<String>,
    /// Instead of the session's download folder; a torrent of two or more files still gets its own folder inside.
    pub base_folder: Option<String>,
    pub overwrite: Option<bool>,
    pub paused: Option<bool>,
    pub initial_peers: Option<Vec<String>>,
    /// Only these files (metainfo indexes, as `TorrentFile.index`) download.
    pub only_files: Option<Vec<u32>>,
    /// Files that were renamed before, each with its path now: read there, never written. One that
    /// is not there is an error.
    pub moved: Option<Vec<MovedFile>>,
    /// Names every filesystem takes; a file that is there under the torrent's own keeps it.
    pub safe_names: Option<bool>,
}

#[napi(object)]
pub struct MovedFile {
    /// As `TorrentFile.index`.
    pub index: u32,
    pub path: String,
}

#[napi(object)]
#[derive(Default)]
pub struct RqbitOpenFileOptions {
    /// Its pieces come after every other open file's.
    pub background: Option<bool>,
}

#[napi(object)]
#[derive(Default)]
pub struct RqbitSessionOptions {
    pub disable_dht: Option<bool>,
    pub disable_dht_persistence: Option<bool>,
    pub enable_upnp: Option<bool>,
    pub listen_port: Option<u16>,
    pub peer_connect_timeout_ms: Option<u32>,
    pub peer_read_write_timeout_ms: Option<u32>,
    pub concurrent_init_limit: Option<u32>,
    pub fastresume: Option<bool>,
    /// Path to the DHT persistence JSON file.
    /// If not set and disable_dht_persistence is false, uses the OS default cache dir.
    /// Set disable_dht_persistence = true to skip file-based DHT state entirely.
    pub dht_config_filename: Option<String>,
    /// Announce URLs added to every torrent once its metadata says it is public.
    pub trackers: Option<Vec<String>>,
}

#[napi(object)]
pub struct TorrentStats {
    pub name: String,
    pub finished: bool,
    pub total_bytes: i64,
    pub downloaded_bytes: i64,
    pub uploaded_bytes: i64,
    pub download_speed: f64,
    pub upload_speed: f64,
    /// Why it stopped, a disk that is gone among others; `startTorrent` checks its files and goes on.
    pub error: Option<String>,
}

#[napi(object)]
pub struct RqbitSessionStats {
    pub fetched_bytes: i64,
    pub uploaded_bytes: i64,
    pub download_speed: f64,
    pub upload_speed: f64,
    pub uptime_seconds: i64,
}

#[napi(object)]
pub struct TorrentFile {
    /// The file's position in the metainfo, padding files counted; what `openFile` takes.
    pub index: u32,
    /// Relative to the torrent's root, as listed in its metainfo.
    pub path: String,
    pub length: i64,
    pub done_bytes: i64,
}

#[napi(object)]
pub struct TorrentPeer {
    pub addr: String,
    pub fetched_bytes: i64,
}

#[napi(object)]
pub struct TorrentDetails {
    pub files: Vec<TorrentFile>,
    /// Connected peers only; librqbit keeps no per-peer upload or rate counters.
    pub peers: Vec<TorrentPeer>,
    /// Announce URLs; librqbit does not expose per-tracker status.
    pub trackers: Vec<String>,
}
