// Mirrors the #[napi] items in src/; keep the two in step.
export declare class RqbitSession {
  static create(downloadPath: string, options?: RqbitSessionOptions | null): Promise<RqbitSession>;
  addTorrent(url: string, options?: RqbitAddTorrentOptions | null): Promise<number>;
  addTorrentBuffer(buffer: Buffer, options?: RqbitAddTorrentOptions | null): Promise<number>;
  getTorrentStats(index: number): Promise<TorrentStats | null>;
  getTorrentDetails(index: number): Promise<TorrentDetails | null>;
  pauseTorrent(index: number): Promise<boolean>;
  startTorrent(index: number): Promise<boolean>;
  listTorrents(): Array<number>;
  waitUntilInitialized(index: number): Promise<boolean>;
  deleteTorrent(index: number, deleteFiles: boolean): Promise<boolean>;
  getSessionStats(): RqbitSessionStats;
  stop(): Promise<void>;
  updateLimits(downloadBps?: number | null, uploadBps?: number | null): void;
}

export declare function initTracing(): void;

export interface RqbitAddTorrentOptions {
  outputFolder?: string;
  overwrite?: boolean;
  paused?: boolean;
  initialPeers?: Array<string>;
}

export interface RqbitSessionOptions {
  disableDht?: boolean;
  disableDhtPersistence?: boolean;
  enableUpnp?: boolean;
  listenPort?: number;
  peerConnectTimeoutMs?: number;
  peerReadWriteTimeoutMs?: number;
  concurrentInitLimit?: number;
  fastresume?: boolean;
  /**
   * Path to the DHT persistence JSON file.
   * If not set and disable_dht_persistence is false, uses the OS default cache dir.
   * Set disable_dht_persistence = true to skip file-based DHT state entirely.
   */
  dhtConfigFilename?: string;
}

export interface RqbitSessionStats {
  fetchedBytes: number;
  uploadedBytes: number;
  downloadSpeed: number;
  uploadSpeed: number;
  uptimeSeconds: number;
}

export interface TorrentStats {
  name: string;
  finished: boolean;
  totalBytes: number;
  downloadedBytes: number;
  uploadedBytes: number;
  downloadSpeed: number;
  uploadSpeed: number;
}

export interface TorrentFile {
  /** Relative to the torrent's root, as listed in its metainfo. */
  path: string;
  length: number;
  doneBytes: number;
}

export interface TorrentPeer {
  addr: string;
  fetchedBytes: number;
}

export interface TorrentDetails {
  files: Array<TorrentFile>;
  /** Connected peers only; librqbit keeps no per-peer upload or rate counters. */
  peers: Array<TorrentPeer>;
  /** Announce URLs; librqbit does not expose per-tracker status. */
  trackers: Array<string>;
}
