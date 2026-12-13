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
            overwrite: options.overwrite.unwrap_or(true),
            paused: options.paused.unwrap_or(false),
            initial_peers,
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
            overwrite: options.overwrite.unwrap_or(true),
            paused: options.paused.unwrap_or(false),
            initial_peers,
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

    /// A read handle on one file; see `RqbitFile`. Async because opening a
    /// stream reconnects peers, which needs the runtime.
    #[napi]
    pub async fn open_file(&self, index: u32, file_index: u32) -> Result<RqbitFile> {
        let handle = self
            .inner
            .get(librqbit::api::TorrentIdOrHash::Id(index as usize))
            .ok_or_else(|| Error::from_reason(format!("no torrent {index}")))?;
        let length = handle
            .with_metadata(|m| m.file_infos.get(file_index as usize).map(|f| f.len))
            .ok()
            .flatten()
            .ok_or_else(|| Error::from_reason(format!("torrent {index} has no file {file_index}")))?;
        let stream = handle
            .stream(file_index as usize)
            .map_err(|e| Error::from_reason(format!("stream: {e}")))?;
        Ok(RqbitFile::new(stream, length))
    }

    /// A torrent's name and files from its metadata, without adding it. A
    /// magnet's metadata comes from its peers and is given up on after
    /// `timeout_ms`; a torrent already in the session is refused.
    #[napi]
    pub async fn peek(&self, url: String, initial_peers: Option<Vec<String>>, timeout_ms: u32) -> Result<TorrentListing> {
        let options = librqbit::AddTorrentOptions {
            list_only: true,
            initial_peers: initial_peers.map(|peers| peers.iter().filter_map(|p| p.parse::<SocketAddr>().ok()).collect()),
            ..Default::default()
        };
        let response = tokio::time::timeout(
            Duration::from_millis(timeout_ms as u64),
            self.inner.add_torrent(AddTorrent::from_url(url), Some(options)),
        )
        .await
        .map_err(|_| Error::from_reason(format!("no metadata within {timeout_ms} ms")))?
        .map_err(|e| Error::from_reason(format!("peek: {e}")))?;
        let librqbit::AddTorrentResponse::ListOnly(listing) = response else {
            return Err(Error::from_reason("torrent is already in the session"));
        };
        let name = listing
            .info
            .name
            .as_ref()
            .map(|n| String::from_utf8_lossy(n.as_ref()).into_owned())
            .unwrap_or_else(|| listing.info_hash.as_string());
        let files = listing
            .info
            .iter_file_details()
            .map_err(|e| Error::from_reason(format!("peek: {e}")))?
            .enumerate()
            .filter(|(_, d)| !d.attrs().padding)
            .map(|(i, d)| {
                let path = d.filename.to_pathbuf().map_err(|e| Error::from_reason(format!("peek: {e}")))?;
                Ok(TorrentFile {
                    index: i as u32,
                    path: path.to_string_lossy().into_owned(),
                    length: d.len as i64,
                    done_bytes: 0,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(TorrentListing { name, files })
    }

    /// Only these files (metainfo indexes, as `TorrentFile.index`) download.
    #[napi]
    pub async fn update_only_files(&self, index: u32, file_indexes: Vec<u32>) -> Result<()> {
        let handle = self
            .inner
            .get(librqbit::api::TorrentIdOrHash::Id(index as usize))
            .ok_or_else(|| Error::from_reason(format!("no torrent {index}")))?;
        self.inner
            .update_only_files(&handle, &file_indexes.iter().map(|i| *i as usize).collect())
            .await
            .map_err(|e| Error::from_reason(format!("update only files: {e}")))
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
    /// schedule; what they answer within a minute joins the torrent. Async
    /// for the runtime the announces are spawned on.
    #[napi]
    pub async fn reannounce(&self, index: u32) -> Result<()> {
        let handle = self
            .inner
            .get(librqbit::api::TorrentIdOrHash::Id(index as usize))
            .ok_or_else(|| Error::from_reason(format!("no torrent {index}")))?;
        self.inner
            .reannounce(&handle, Duration::from_secs(60))
            .map_err(|e| Error::from_reason(format!("reannounce: {e}")))
    }

    #[napi]
    pub fn update_limits(&self, download_bps: Option<u32>, upload_bps: Option<u32>) {
        self.inner.ratelimits.set_download_bps(download_bps.and_then(NonZeroU32::new));
        self.inner.ratelimits.set_upload_bps(upload_bps.and_then(NonZeroU32::new));
    }
}
