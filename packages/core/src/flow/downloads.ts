import { externalDownloader } from "../adapters";
import type { Config } from "../config";
import type { Db } from "../db";
import { DOWNLOADS_KEY, DownloadsOverlay, getSetting } from "../db/settings";
import { ok, type R } from "../result";
import type { Downloader } from "../types";

// Where the external client comes from. An external client in config.toml is
// the operator's word and locks this; "builtin" means none is set anywhere
// and the daemon's own engine takes every download.
export type DownloadsView = { source: "config" | "web" | "builtin"; external?: DownloadsOverlay };

const fromConfig = (config: Config): DownloadsOverlay | undefined =>
  config.clients.transmission
    ? { kind: "transmission", ...config.clients.transmission }
    : config.clients.qbittorrent
      ? { kind: "qbittorrent", ...config.clients.qbittorrent }
      : undefined;

export const downloadsView = (config: Config, db: Db): R<DownloadsView> => {
  const locked = fromConfig(config);
  if (locked) return ok({ source: "config", external: locked });
  return getSetting(db, DOWNLOADS_KEY, DownloadsOverlay).map((saved) =>
    saved ? { source: "web", external: saved } : { source: "builtin" },
  );
};

// `built` is what config.toml gave buildAdapters (with the right builtin for
// this process); the web-saved client goes in front of it, since an external
// client is preferred over builtin. Read on every use, like indexers, so a
// change in the web app applies to the next download without a restart.
export const activeDownloaders = (config: Config, db: Db, built: Downloader[]): R<Downloader[]> =>
  downloadsView(config, db).map((view) =>
    view.source === "web" && view.external ? [externalDownloader(view.external.kind, view.external), ...built] : built,
  );
