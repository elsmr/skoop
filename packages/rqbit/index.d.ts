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
  /**
   * A torrent's name and files from its metadata, without adding it. A magnet's
   * metadata comes from its peers and is given up on after `timeoutMs`; a
   * torrent already in the session is refused.
   */
  peek(url: string, initialPeers: Array<string> | undefined | null, timeoutMs: number): Promise<TorrentListing>;
  /** Only these files (metainfo indexes, as `TorrentFile.index`) download. */
  updateOnlyFiles(index: number, fileIndexes: Array<number>): Promise<void>;
  /** False when the torrent already knows the peer. */
  addPeer(index: number, addr: string): boolean;
  /** Asks the trackers and the DHT for peers now; what they answer within a minute joins the torrent. */
  reannounce(index: number): Promise<void>;
  /** Async because opening a stream reconnects peers. */
  openFile(index: number, fileIndex: number): Promise<RqbitFile>;
}

/**
 * One open read handle on a file inside a torrent. While it exists the pieces
 * after its last read position are fetched ahead of everything else; `read`
 * resolves only once the bytes are on disk, and waits until `close` for a
 * piece that never comes.
 */
export declare class RqbitFile {
  get length(): number;
  /** Clipped to the file; empty at EOF. One read at a time. */
  read(offset: number, length: number): Promise<Buffer>;
  /** Drops the stream and its claim on piece priority; a pending read rejects. */
  close(): Promise<void>;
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
  /** Announce URLs added to every torrent once its metadata says it is public. */
  trackers?: Array<string>;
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
  /** The file's position in the metainfo, padding files counted; what `openFile` takes. */
  index: number;
  /** Relative to the torrent's root, as listed in its metainfo. */
  path: string;
  length: number;
  doneBytes: number;
}

export interface TorrentListing {
  name: string;
  /** `doneBytes` is 0: nothing is downloaded to list them. */
  files: Array<TorrentFile>;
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
