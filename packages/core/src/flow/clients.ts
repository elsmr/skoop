import { externalDownloader } from "../adapters";
import { type Config, holdsLogin, withoutLogin } from "../config";
import type { Db } from "../db";
import { ClientsOverlay, invalid, type Downloader, type ClientsView } from "@skoop/contract";
import { CLIENTS_KEY, deleteSetting, getSetting, putSetting } from "../db/settings";
import { errAsync, fromSafe, lift, ok, okAsync, type R, type RA } from "@skoop/std/result";

// Where the external client comes from. An external client in config.toml is
// the operator's word and locks this; "builtin" means none is set anywhere
// and the daemon's own engine takes every download.

const fromConfig = (config: Config): ClientsOverlay | undefined =>
  config.clients.transmission
    ? { kind: "transmission", ...config.clients.transmission }
    : config.clients.qbittorrent
      ? { kind: "qbittorrent", ...config.clients.qbittorrent }
      : undefined;

type InForce = { source: ClientsView["source"]; external?: ClientsOverlay };
const inForce = (config: Config, db: Db): R<InForce> => {
  const locked = fromConfig(config);
  if (locked) return ok({ source: "config", external: locked });
  return getSetting(db, CLIENTS_KEY, ClientsOverlay).map((saved) =>
    saved ? { source: "web", external: saved } : { source: "builtin" },
  );
};

const withoutPass = ({ pass, url, ...rest }: ClientsOverlay) => ({
  ...rest,
  url: withoutLogin(url),
  ...(pass && { pass_saved: true }),
});
export const clientsView = (config: Config, db: Db): R<ClientsView> =>
  inForce(config, db).map(({ source, external }) => ({ source, ...(external && { external: withoutPass(external) }) }));

// `built` is what config.toml gave buildAdapters (with the right builtin for
// this process); the web-saved client goes in front of it, since an external
// client is preferred over builtin. Read on every use, like indexers, so a
// change in the web app applies to the next download without a restart.
export const activeDownloaders = (config: Config, db: Db, built: Downloader[]): R<Downloader[]> =>
  inForce(config, db).map((view) =>
    view.source === "web" && view.external ? [externalDownloader(view.external.kind, view.external), ...built] : built,
  );

const unlocked = (config: Config, db: Db): RA<InForce> =>
  lift(inForce(config, db)).andThen((view) =>
    view.source === "config"
      ? errAsync(invalid("the torrent client comes from config.toml; edit it there", "client_from_config"))
      : okAsync(view),
  );

// An external client outranks builtin for every new download, so one that
// does not answer is refused rather than saved.
// A password left out is the saved one, as the view does not have it to send
// back; only to the address and user it was saved for.
export const saveClients = (config: Config, db: Db, p: ClientsOverlay): RA<ClientsView> =>
  unlocked(config, db)
    .andThen((was) =>
      holdsLogin(p.url)
        ? errAsync(invalid("the URL must not hold a user or password; they have fields of their own"))
        : okAsync(was),
    )
    .map(({ external: had }): ClientsOverlay => {
      const same = had && had.kind === p.kind && had.url === p.url && had.user === p.user;
      return p.pass === undefined && same && had.pass ? { ...p, pass: had.pass } : p;
    })
    .andThen((spec) =>
      fromSafe(externalDownloader(spec.kind, spec).test()).andThen((check) =>
        check.ok === false ? errAsync(invalid(check.detail ?? `${p.kind} did not answer`)) : okAsync(spec),
      ),
    )
    .andThen((spec) => lift(putSetting(db, CLIENTS_KEY, spec).andThen(() => clientsView(config, db))));

export const clearClients = (config: Config, db: Db): RA<ClientsView> =>
  unlocked(config, db).andThen(() => lift(deleteSetting(db, CLIENTS_KEY).andThen(() => clientsView(config, db))));
