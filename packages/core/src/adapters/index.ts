import type { Config, CustomIndexerConfig, TorznabIndexerConfig } from "../config";
import { keyframesEnricher } from "./enrichers/keyframes";
import { skipsEnricher } from "./enrichers/skips";
import { timingEnricher } from "./enrichers/timing";
import { subtitlesEnricher } from "./enrichers/subtitles";
import { trickplayEnricher } from "./enrichers/trickplay";
import { type Failure, present } from "../result";
import type { Debug, Downloader, Enricher, Indexer, Metadata, Player } from "../types";
import { builtinLocal, builtinRemote, type Engine } from "./downloaders/builtin";
import { type Accel, hwaccel } from "./hwaccel";
import { qbittorrent } from "./downloaders/qbittorrent";
import { transmission } from "./downloaders/transmission";
import { custom } from "./indexers/custom";
import { torznab } from "./indexers/torznab";
import { cinemeta } from "./metadata/cinemeta";
import { mdblist } from "./metadata/mdblist";
import { omdb } from "./metadata/omdb";
import { tmdb } from "./metadata/tmdb";
import { tvmaze } from "./metadata/tvmaze";
import { jellyfin } from "./players/jellyfin";
import { plex } from "./players/plex";
import { ffprobe } from "./probe";
import { subtitleProviders } from "./subtitles";

export type { Engine } from "./downloaders/builtin";
export { type Accel, type Detected, hwaccel } from "./hwaccel";
export { ffprobeCheck } from "./probe";
export { subtitleProviders } from "./subtitles";

export type Adapters = {
  metadata: Metadata[];
  indexers: Indexer[];
  downloaders: Downloader[];
  players: Player[];
  enrichers: Enricher[];
  hwaccel: Accel;
};

const metadataFor = (c: Config): Metadata[] => {
  const all = new Map<string, Metadata | undefined>([
    ["cinemeta", cinemeta],
    ["tvmaze", tvmaze],
    ["tmdb", c.metadata.tmdb ? tmdb(c.metadata.tmdb) : undefined],
    ["omdb", c.metadata.omdb ? omdb(c.metadata.omdb) : undefined],
    ["mdblist", c.metadata.mdblist ? mdblist(c.metadata.mdblist) : undefined],
  ]);
  return present(c.metadata.order.map((n) => all.get(n)));
};

// No languages, or no keyed provider, means no enricher: nothing gets queued.
const subtitles = (c: Config, log: (f: Failure) => void, debug?: Debug): Enricher | undefined => {
  const providers = subtitleProviders(c);
  const s = c.enrich.subtitles;
  return s.languages.length && providers.length ? subtitlesEnricher(s, providers, ffprobe(), log, debug) : undefined;
};

export type IndexerSpec = ({ kind: "custom" } & CustomIndexerConfig) | ({ kind: "torznab" } & TorznabIndexerConfig);

// One adapter from one spec, wherever it came from (config.toml or the web).
// `defaultTrackers` fills in for a custom indexer that lists none.
export const indexerFrom = (name: string, spec: IndexerSpec, defaultTrackers: string[] = []): Indexer =>
  spec.kind === "torznab"
    ? torznab(name, spec)
    : custom(name, { ...spec, trackers: spec.trackers.length ? spec.trackers : defaultTrackers });

// The indexers config.toml declares, tagged for the same treatment as db rows.
export const configIndexerSpecs = (c: Config): { name: string; spec: IndexerSpec }[] => [
  ...Object.entries(c.indexers.custom).map(([name, cfg]) => ({ name, spec: { kind: "custom" as const, ...cfg } })),
  ...Object.entries(c.indexers.torznab).map(([name, cfg]) => ({ name, spec: { kind: "torznab" as const, ...cfg } })),
];

// `engine` is the in-process torrent engine, present only in the daemon;
// every other process reaches it through the daemon's API.
export const buildAdapters = (
  c: Config,
  log: (f: Failure) => void = () => {},
  debug?: Debug,
  engine?: Engine,
  ffmpeg = Bun.which("ffmpeg") ?? undefined,
  accel = hwaccel(c.hwaccel, ffmpeg),
): Adapters => ({
  hwaccel: accel,
  metadata: metadataFor(c),
  indexers: configIndexerSpecs(c).map(({ name, spec }) => indexerFrom(name, spec, c.indexers.trackers)),
  downloaders: present([
    c.clients.transmission && transmission(c.clients.transmission),
    c.clients.qbittorrent && qbittorrent(c.clients.qbittorrent),
    c.clients.builtin &&
      (engine ? builtinLocal(engine, c.clients.builtin) : builtinRemote(c.daemon.listen, c.clients.builtin)),
  ]),
  players: present([c.players.jellyfin && jellyfin(c.players.jellyfin), c.players.plex && plex(c.players.plex)]),
  enrichers: present([
    subtitles(c, log, debug),
    c.enrich.trickplay.enabled ? trickplayEnricher(c.enrich.trickplay, ffmpeg, accel, ffprobe(), log) : undefined,
    c.enrich.keyframes.enabled ? keyframesEnricher(ffprobe()) : undefined,
    c.enrich.skips.enabled ? skipsEnricher(c.enrich.skips, ffmpeg, Bun.which("ffprobe") ?? undefined) : undefined,
    c.enrich.subtitle_timing.enabled ? timingEnricher(ffmpeg, Bun.which("ffprobe") ?? undefined) : undefined,
  ]),
});
