use std::sync::Arc;
use std::time::Duration;
use std::num::NonZeroU32;
use std::net::SocketAddr;
use librqbit::{Session, AddTorrent};
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::file::RqbitFile;
use crate::models::*;

#[napi]
pub struct RqbitSession {
    pub(crate) inner: Arc<Session>,
}

#[napi]
impl RqbitSession {
    #[napi(factory)]
    pub async fn create(download_path: String, options: Option<RqbitSessionOptions>) -> Result<Self> {
        tracing::info!(path = %download_path, "creating rqbit session");
        let mut rqbit_opts = librqbit::SessionOptions::default();
        if let Some(opts) = options {
            if let Some(disable_dht) = opts.disable_dht {
                rqbit_opts.disable_dht = disable_dht;
            }
            // Handle DHT persistence: if the caller explicitly sets disable_dht_persistence,
            // respect it. Otherwise, if a custom filename is given, use it; if neither is set,
            // default to disabling persistence to avoid errors from the OS default cache dir.
            if let Some(disable_dht_persistence) = opts.disable_dht_persistence {
                rqbit_opts.disable_dht_persistence = disable_dht_persistence;
                if !disable_dht_persistence {
                    // persistence is enabled — apply filename if provided
                    if let Some(filename) = opts.dht_config_filename {
                        rqbit_opts.dht_config = Some(librqbit::dht::PersistentDhtConfig {
                            config_filename: Some(filename.into()),
                            dump_interval: None,
                        });
                    }
                }
            } else if let Some(filename) = opts.dht_config_filename {
                // caller gave a filename but didn't disable persistence — use it
                rqbit_opts.dht_config = Some(librqbit::dht::PersistentDhtConfig {
                    config_filename: Some(filename.into()),
                    dump_interval: None,
                });
            } else {
                // No explicit choice: disable persistence to avoid OS-dir failures
                rqbit_opts.disable_dht_persistence = true;
            }
            if let Some(enable_upnp) = opts.enable_upnp {
                rqbit_opts.enable_upnp_port_forwarding = enable_upnp;
            }
            if let Some(port) = opts.listen_port {
                rqbit_opts.listen_port_range = Some(port..port + 1);
            }
            if let Some(limit) = opts.concurrent_init_limit {
                rqbit_opts.concurrent_init_limit = Some(limit as usize);
            }
            if let Some(trackers) = opts.trackers {
                rqbit_opts.trackers = trackers
                    .iter()
                    .map(|t| url::Url::parse(t).map_err(|e| Error::from_reason(format!("tracker {t}: {e}"))))
                    .collect::<Result<_>>()?;
            }
            if let Some(fastresume) = opts.fastresume {
                rqbit_opts.fastresume = fastresume;
            }
            if opts.peer_connect_timeout_ms.is_some() || opts.peer_read_write_timeout_ms.is_some() {
                let mut peer_opts = librqbit::PeerConnectionOptions::default();
                if let Some(ms) = opts.peer_connect_timeout_ms {
                    peer_opts.connect_timeout = Some(Duration::from_millis(ms as u64));
                }
                if let Some(ms) = opts.peer_read_write_timeout_ms {
                    peer_opts.read_write_timeout = Some(Duration::from_millis(ms as u64));
                }
                rqbit_opts.peer_opts = Some(peer_opts);
            }
        } else {
            // No options passed at all: disable DHT persistence by default
            rqbit_opts.disable_dht_persistence = true;
        }

        
        let session = Session::new_with_opts(download_path.into(), rqbit_opts)
            .await
            .map_err(|e| {
                tracing::error!(error = %e, "failed to create session");
                Error::from_reason(format!("Failed to create session: {}", e))
            })?;
        Ok(RqbitSession {
            inner: session,
        })
    }

    #[napi]
    pub async fn add_torrent(&self, url: String, options: Option<RqbitAddTorrentOptions>) -> Result<u32> {
        let options = options.unwrap_or_default();
        let initial_peers = options.initial_peers.as_ref().map(|peers| {
            peers.iter()
                .filter_map(|p| p.parse::<SocketAddr>().ok())
                .collect::<Vec<_>>()
        });

        let rqbit_options = librqbit::AddTorrentOptions {
            output_folder: options.output_folder.clone(),
            base_folder: options.base_folder.clone(),
            overwrite: options.overwrite.unwrap_or(true),
            paused: options.paused.unwrap_or(false),
            initial_peers,
            only_files: options.only_files.map(|f| f.into_iter().map(|i| i as usize).collect()),
            moved: options
                .moved
                .unwrap_or_default()
                .into_iter()
                .map(|f| (f.index as usize, f.path.into()))
                .collect(),
            safe_names: options.safe_names.unwrap_or(false),
            ..Default::default()
        };
        let response = self.inner.add_torrent(AddTorrent::from_url(url), Some(rqbit_options))
            .await
            .map_err(|e| {
                tracing::error!(error = %e, "failed to add torrent");
                Error::from_reason(format!("Failed to add torrent: {}", e))
            })?;
        
        match response {
            librqbit::AddTorrentResponse::Added(id, _) => Ok(id as u32),
            librqbit::AddTorrentResponse::AlreadyManaged(id, _) => Ok(id as u32),
            _ => Err(Error::from_reason("Unexpected response from add_torrent")),
        }
    }

    #[napi]
    pub async fn add_torrent_buffer(&self, buffer: Buffer, options: Option<RqbitAddTorrentOptions>) -> Result<u32> {
        let options = options.unwrap_or_default();
        let initial_peers = options.initial_peers.as_ref().map(|peers| {
            peers.iter()
                .filter_map(|p| p.parse::<SocketAddr>().ok())
                .collect::<Vec<_>>()
        });

        let rqbit_options = librqbit::AddTorrentOptions {
            output_folder: options.output_folder.clone(),
            base_folder: options.base_folder.clone(),
            overwrite: options.overwrite.unwrap_or(true),
            paused: options.paused.unwrap_or(false),
            initial_peers,
            only_files: options.only_files.map(|f| f.into_iter().map(|i| i as usize).collect()),
            moved: options
                .moved
                .unwrap_or_default()
                .into_iter()
                .map(|f| (f.index as usize, f.path.into()))
                .collect(),
            safe_names: options.safe_names.unwrap_or(false),
            ..Default::default()
        };
        let bytes = bytes::Bytes::from(buffer.as_ref().to_vec());
        let response = self.inner.add_torrent(AddTorrent::from_bytes(bytes), Some(rqbit_options))
            .await
            .map_err(|e| {
                tracing::error!(error = %e, "failed to add torrent from buffer");
                Error::from_reason(format!("Failed to add torrent from buffer: {}", e))
            })?;
        
        match response {
            librqbit::AddTorrentResponse::Added(id, _) => Ok(id as u32),
            librqbit::AddTorrentResponse::AlreadyManaged(id, _) => Ok(id as u32),
            _ => Err(Error::from_reason("Unexpected response from add_torrent_buffer")),
        }
    }

    #[napi]
    pub async fn get_torrent_stats(&self, index: u32) -> Result<Option<TorrentStats>> {
        if let Some(handle) = self.inner.get(librqbit::api::TorrentIdOrHash::Id(index as usize)) {
            let stats = handle.stats();
            let (download_speed, upload_speed) = stats.live.as_ref()
                .map(|l| (l.download_speed.mbps, l.upload_speed.mbps))
                .unwrap_or((0.0, 0.0));
            
            Ok(Some(TorrentStats {
                name: handle.name().unwrap_or_default(),
                finished: stats.finished,
                total_bytes: stats.total_bytes as i64,
                downloaded_bytes: stats.progress_bytes as i64,
                uploaded_bytes: stats.uploaded_bytes as i64,
                download_speed,
                upload_speed,
                error: stats.error,
            }))
        } else {
            Ok(None)
        }
    }

    #[napi]
    pub async fn get_torrent_details(&self, index: u32) -> Result<Option<TorrentDetails>> {
        let Some(handle) = self.inner.get(librqbit::api::TorrentIdOrHash::Id(index as usize)) else {
            return Ok(None);
        };
        let file_progress = handle.stats().file_progress;
        // Before its metadata arrives a magnet has no files to list.
        let files = handle
            .with_metadata(|m| {
                m.file_infos
                    .iter()
                    .enumerate()
                    .filter(|(_, f)| !f.attrs.padding)
                    .map(|(i, f)| TorrentFile {
                        index: i as u32,
                        path: f.relative_filename.to_string_lossy().into_owned(),
                        length: f.len as i64,
                        done_bytes: file_progress.get(i).copied().unwrap_or(0) as i64,
                    })
                    .collect()
            })
            .unwrap_or_default();
        let peers = handle
            .live()
            .map(|live| {
                live.per_peer_stats_snapshot(Default::default())
                    .peers
                    .into_iter()
                    .map(|(addr, p)| TorrentPeer {
                        addr,
                        fetched_bytes: p.counters.fetched_bytes as i64,
                    })
                    .collect()
            })
            .unwrap_or_default();
        // A HashSet in librqbit; sorted so the list does not reshuffle between polls.
        let mut trackers: Vec<String> =
            handle.shared().trackers.iter().map(|u| u.to_string()).collect();
        trackers.sort();
        Ok(Some(TorrentDetails { files, peers, trackers }))
    }

    #[napi]
    pub async fn pause_torrent(&self, index: u32) -> Result<bool> {
        if let Some(handle) = self.inner.get(librqbit::api::TorrentIdOrHash::Id(index as usize)) {
            self.inner.pause(&handle).await
                .map_err(|e| Error::from_reason(format!("Failed to pause: {}", e)))?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    #[napi]
    pub async fn start_torrent(&self, index: u32) -> Result<bool> {
        if let Some(handle) = self.inner.get(librqbit::api::TorrentIdOrHash::Id(index as usize)) {
            self.inner.unpause(&handle).await
                .map_err(|e| Error::from_reason(format!("Failed to start: {}", e)))?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// The caller renamed the file to `path`: it is opened there from now on,
    /// and deleting the torrent leaves it.
    #[napi]
    pub fn set_moved(&self, index: u32, file_index: u32, path: String) -> Result<()> {
        self.inner
            .get(librqbit::api::TorrentIdOrHash::Id(index as usize))
            .ok_or_else(|| Error::from_reason(format!("no torrent {index}")))?
            .set_moved(file_index as usize, path.into());
        Ok(())
    }

    #[napi]
    pub fn list_torrents(&self) -> Vec<u32> {
        self.inner.with_torrents(|torrents| {
            torrents.map(|(id, _)| id as u32).collect()
        })
    }

    #[napi]
    pub async fn wait_until_initialized(&self, index: u32) -> Result<bool> {
        if let Some(handle) = self.inner.get(librqbit::api::TorrentIdOrHash::Id(index as usize)) {
            handle.wait_until_initialized().await
                .map_err(|e| Error::from_reason(format!("Failed to wait: {}", e)))?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    #[napi]
    pub async fn delete_torrent(&self, index: u32, delete_files: bool) -> Result<bool> {
        self.inner.delete(librqbit::api::TorrentIdOrHash::Id(index as usize), delete_files).await
            .map_err(|e| Error::from_reason(format!("Failed to delete: {}", e)))?;
        Ok(true)
    }

    #[napi]
    pub fn get_session_stats(&self) -> RqbitSessionStats {
        let stats = self.inner.stats_snapshot();
        RqbitSessionStats {
            fetched_bytes: stats.fetched_bytes as i64,
            uploaded_bytes: stats.uploaded_bytes as i64,
            download_speed: stats.download_speed.mbps,
            upload_speed: stats.upload_speed.mbps,
            uptime_seconds: stats.uptime_seconds as i64,
        }
    }

    #[napi]
    pub async fn stop(&self) {
        self.inner.stop().await;
    }

    /// A read handle on one file; see `RqbitFile`. Waits for the torrent's
    /// check of the data on disk; async also because opening a stream
    /// reconnects peers, which needs the runtime.
    #[napi]
    pub async fn open_file(&self, index: u32, file_index: u32, options: Option<RqbitOpenFileOptions>) -> Result<RqbitFile> {
        let handle = self
            .inner
            .get(librqbit::api::TorrentIdOrHash::Id(index as usize))
            .ok_or_else(|| Error::from_reason(format!("no torrent {index}")))?;
        let length = handle
            .with_metadata(|m| m.file_infos.get(file_index as usize).map(|f| f.len))
            .ok()
            .flatten()
            .ok_or_else(|| Error::from_reason(format!("torrent {index} has no file {file_index}")))?;
        // A stream reads the torrent's files, which it holds only once its check of what is
        // on disk is done; removed meanwhile, the wait fails.
        handle
            .wait_until_initialized()
            .await
            .map_err(|e| Error::from_reason(format!("open: {e}")))?;
        let stream = handle
            .stream(file_index as usize, options.and_then(|o| o.background).unwrap_or(false))
            .map_err(|e| Error::from_reason(format!("stream: {e}")))?;
        Ok(RqbitFile::new(stream, length))
    }

    /// Hands the torrent a peer to connect to; false when it already knows it.
    #[napi]
    pub fn add_peer(&self, index: u32, addr: String) -> Result<bool> {
        let addr: SocketAddr = addr
            .parse()
            .map_err(|e| Error::from_reason(format!("peer {addr}: {e}")))?;
        self.inner
            .get(librqbit::api::TorrentIdOrHash::Id(index as usize))
            .and_then(|h| h.live())
            .ok_or_else(|| Error::from_reason(format!("torrent {index} is not live")))?
            .add_peer_if_not_seen(addr)
            .map_err(|e| Error::from_reason(format!("add peer: {e}")))
    }

    /// Asks the trackers and the DHT for peers now, outside the announce
    /// schedule; what they answer within a minute joins the torrent, and
    /// asking again within that minute does nothing. An `automatic` one, which
    /// no user asked for, does nothing for a torrent not known to be public: a
    /// private tracker penalises announces off its schedule. Async for the
    /// runtime the announces are spawned on.
    #[napi]
    pub async fn reannounce(&self, index: u32, automatic: Option<bool>) -> Result<()> {
        let handle = self
            .inner
            .get(librqbit::api::TorrentIdOrHash::Id(index as usize))
            .ok_or_else(|| Error::from_reason(format!("no torrent {index}")))?;
        let public = matches!(handle.with_metadata(|m| m.info.private), Ok(false));
        if automatic.unwrap_or(false) && !public {
            return Ok(());
        }
        self.inner
            .reannounce(&handle, Duration::from_secs(60))
            .map_err(|e| Error::from_reason(format!("reannounce: {e}")))
    }

    /// The port peers connect to; with `listenPort` 0 the one the OS picked.
    #[napi(getter)]
    pub fn listen_port(&self) -> Option<u16> {
        self.inner.tcp_listen_port()
    }

    #[napi]
    pub fn update_limits(&self, download_bps: Option<u32>, upload_bps: Option<u32>) {
        self.inner.ratelimits.set_download_bps(download_bps.and_then(NonZeroU32::new));
        self.inner.ratelimits.set_upload_bps(upload_bps.and_then(NonZeroU32::new));
    }
}
