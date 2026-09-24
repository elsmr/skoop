import { externalDownloader } from "../adapters";
import type { Config } from "../config";
import type { Db } from "../db";
import { CLIENTS_KEY, ClientsOverlay, deleteSetting, getSetting, putSetting } from "../db/settings";
import { errAsync, fromSafe, invalid, lift, ok, okAsync, type R, type RA } from "../result";
import type { Downloader } from "../types";

// Where the external client comes from. An external client in config.toml is
// the operator's word and locks this; "builtin" means none is set anywhere
// and the daemon's own engine takes every download.
export type ClientsView = { source: "config" | "web" | "builtin"; external?: ClientsOverlay };

const fromConfig = (config: Config): ClientsOverlay | undefined =>
  config.clients.transmission
    ? { kind: "transmission", ...config.clients.transmission }
    : config.clients.qbittorrent
      ? { kind: "qbittorrent", ...config.clients.qbittorrent }
      : undefined;

export const clientsView = (config: Config, db: Db): R<ClientsView> => {
  const locked = fromConfig(config);
  if (locked) return ok({ source: "config", external: locked });
  return getSetting(db, CLIENTS_KEY, ClientsOverlay).map((saved) =>
    saved ? { source: "web", external: saved } : { source: "builtin" },
  );
};

// `built` is what config.toml gave buildAdapters (with the right builtin for
// this process); the web-saved client goes in front of it, since an external
// client is preferred over builtin. Read on every use, like indexers, so a
// change in the web app applies to the next download without a restart.
export const activeDownloaders = (config: Config, db: Db, built: Downloader[]): R<Downloader[]> =>
  clientsView(config, db).map((view) =>
    view.source === "web" && view.external ? [externalDownloader(view.external.kind, view.external), ...built] : built,
  );

const unlocked = (config: Config, db: Db): RA<ClientsView> =>
  lift(clientsView(config, db)).andThen((view) =>
    view.source === "config"
      ? errAsync(invalid("the torrent client comes from config.toml; edit it there", "client_from_config"))
      : okAsync(view),
  );

// An external client outranks builtin for every new download, so one that
// does not answer is refused rather than saved.
export const saveClients = (config: Config, db: Db, p: ClientsOverlay): RA<ClientsView> =>
  unlocked(config, db)
    .andThen(() => fromSafe(externalDownloader(p.kind, p).test()))
    .andThen((check) =>
      check.ok === false ? errAsync(invalid(check.detail ?? `${p.kind} did not answer`)) : okAsync(p),
    )
    .andThen((spec) => lift(putSetting(db, CLIENTS_KEY, spec).andThen(() => clientsView(config, db))));

export const clearClients = (config: Config, db: Db): RA<ClientsView> =>
  unlocked(config, db).andThen(() => lift(deleteSetting(db, CLIENTS_KEY).andThen(() => clientsView(config, db))));
