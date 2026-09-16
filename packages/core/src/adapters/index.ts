import type { Config } from "../config";
import { keyframesEnricher } from "./enrichers/keyframes";
import { subtitlesEnricher } from "./enrichers/subtitles";
import { trickplayEnricher } from "./enrichers/trickplay";
import type { Failure } from "../result";
import type { Debug, Downloader, Enricher, Indexer, Metadata, Player } from "../types";
import { builtinLocal, builtinRemote, type Engine } from "./downloaders/builtin";
import { qbittorrent } from "./downloaders/qbittorrent";
import { transmission } from "./downloaders/transmission";
import { custom } from "./indexers/custom";
import { torznab } from "./indexers/torznab";
import { cinemeta } from "./metadata/cinemeta";
import { omdb } from "./metadata/omdb";
import { tmdb } from "./metadata/tmdb";
import { tvmaze } from "./metadata/tvmaze";
import { jellyfin } from "./players/jellyfin";
import { plex } from "./players/plex";
import { ffprobe } from "./probe";
import { subtitleProviders } from "./subtitles";

export type { Engine } from "./downloaders/builtin";

export type Adapters = {
  metadata: Metadata[];
  indexers: Indexer[];
  downloaders: Downloader[];
  players: Player[];
  enrichers: Enricher[];
};

const present = <T>(xs: (T | undefined)[]) => xs.filter((x): x is T => x !== undefined);

const metadataFor = (c: Config): Metadata[] => {
  const all = new Map<string, Metadata | undefined>([
    ["cinemeta", cinemeta],
    ["tvmaze", tvmaze],
    ["tmdb", c.metadata.tmdb ? tmdb(c.metadata.tmdb) : undefined],
    ["omdb", c.metadata.omdb ? omdb(c.metadata.omdb) : undefined],
  ]);
  return present(c.metadata.order.map((n) => all.get(n)));
};

// No languages, or no keyed provider, means no enricher: nothing gets queued.
const subtitles = (c: Config, log: (f: Failure) => void, debug?: Debug): Enricher | undefined => {
  const providers = subtitleProviders(c);
  const s = c.enrich.subtitles;
  return s.languages.length && providers.length ? subtitlesEnricher(s, providers, ffprobe(), log, debug) : undefined;
};

// `engine` is the in-process torrent engine, present only in the daemon;
// every other process reaches it through the daemon's API.
export const buildAdapters = (
  c: Config,
  log: (f: Failure) => void = () => {},
  debug?: Debug,
  engine?: Engine,
): Adapters => ({
  metadata: metadataFor(c),
  indexers: [
    ...Object.entries(c.indexers.custom).map(([name, cfg]) => custom(name, cfg)),
    ...Object.entries(c.indexers.torznab).map(([name, cfg]) => torznab(name, cfg)),
  ],
  downloaders: present([
    c.clients.transmission && transmission(c.clients.transmission),
    c.clients.qbittorrent && qbittorrent(c.clients.qbittorrent),
    c.clients.builtin &&
      (engine ? builtinLocal(engine, c.clients.builtin) : builtinRemote(c.daemon.listen, c.clients.builtin)),
  ]),
  players: present([c.players.jellyfin && jellyfin(c.players.jellyfin), c.players.plex && plex(c.players.plex)]),
  enrichers: present([
    subtitles(c, log, debug),
    c.enrich.trickplay.enabled ? trickplayEnricher(c.enrich.trickplay, Bun.which("ffmpeg") ?? undefined) : undefined,
    c.enrich.keyframes.enabled ? keyframesEnricher(ffprobe()) : undefined,
  ]),
});
