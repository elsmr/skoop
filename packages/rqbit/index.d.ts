// Mirrors the #[napi] items in src/; keep the two in step.
export declare class RqbitSession {
  static create(downloadPath: string, options?: RqbitSessionOptions | null): Promise<RqbitSession>;
  /** The port peers connect to; with `listenPort` 0 the one the OS picked. */
  get listenPort(): number | null;
  addTorrent(url: string, options?: RqbitAddTorrentOptions | null): Promise<number>;
  addTorrentBuffer(buffer: Buffer, options?: RqbitAddTorrentOptions | null): Promise<number>;
  getTorrentStats(index: number): Promise<TorrentStats | null>;
  getTorrentDetails(index: number): Promise<TorrentDetails | null>;
  pauseTorrent(index: number): Promise<boolean>;
  startTorrent(index: number): Promise<boolean>;
  /**
   * The caller renamed the file to `path`: it is opened there from now on, and deleting the
   * torrent leaves it.
   */
  setMoved(index: number, fileIndex: number, path: string): void;
  listTorrents(): Array<number>;
  waitUntilInitialized(index: number): Promise<boolean>;
  deleteTorrent(index: number, deleteFiles: boolean): Promise<boolean>;
  getSessionStats(): RqbitSessionStats;
  stop(): Promise<void>;
  updateLimits(downloadBps?: number | null, uploadBps?: number | null): void;
  /** False when the torrent already knows the peer. */
  addPeer(index: number, addr: string): boolean;
  /**
   * Asks the trackers and the DHT for peers now; what they answer within a minute joins the
   * torrent, and asking again within that minute does nothing. An `automatic` one does
   * nothing for a torrent not known to be public.
   */
  reannounce(index: number, automatic?: boolean | null): Promise<void>;
  /** Waits for the torrent's check of the data on disk; rejects if it is removed meanwhile. */
  openFile(index: number, fileIndex: number, options?: RqbitOpenFileOptions | null): Promise<RqbitFile>;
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
  /** Instead of the session's download folder; a torrent of two or more files still gets its own folder inside. */
  baseFolder?: string;
  overwrite?: boolean;
  paused?: boolean;
  initialPeers?: Array<string>;
  /** Only these files (metainfo indexes, as `TorrentFile.index`) download. */
  onlyFiles?: Array<number>;
  /** Files that were renamed before, each with its path now: read there, never written. One that is not there is an error. */
  moved?: Array<MovedFile>;
  /** Names every filesystem takes; a file that is there under the torrent's own keeps it. */
  safeNames?: boolean;
}

export interface MovedFile {
  /** As `TorrentFile.index`. */
  index: number;
  path: string;
}

export interface RqbitOpenFileOptions {
  /** Its pieces come after every other open file's. */
  background?: boolean;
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
  /** Why it stopped, a disk that is gone among others; `startTorrent` checks its files and goes on. */
  error?: string;
}

export interface TorrentFile {
  /** The file's position in the metainfo, padding files counted; what `openFile` takes. */
  index: number;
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
