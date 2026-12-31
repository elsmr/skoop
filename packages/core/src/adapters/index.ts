import type {
  CustomIndexerConfig,
  TorznabIndexerConfig,
  Downloader,
  Enricher,
  Indexer,
  Metadata,
  Player,
} from "@skoop/contract";
import { type Config, localUrl, paths } from "../config";
import { buildEnrichers } from "./enrichers";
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
import { present } from "@skoop/std/result";
export type { Engine } from "./downloaders/builtin";
export { type Images, images } from "./images";
export { type Accel, type Detected, hwaccel } from "./hwaccel";
export { ffprobeCheck } from "./probe";
export { toCheck } from "./check";
export { resultCheck } from "./indexers/answer";
export { detect, guess } from "./indexers/detect";
export { type Line, lineOf, named, nameFor, parseLine } from "./indexers/line";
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

export type ExternalKind = "transmission" | "qbittorrent";
export const externalDownloader = (kind: ExternalKind, cfg: NonNullable<Config["clients"][ExternalKind]>) =>
  kind === "transmission" ? transmission(cfg) : qbittorrent(cfg);

// `engine` is the in-process torrent engine, present only in the daemon;
// every other process reaches it through the daemon's API.
export const buildAdapters = (
  c: Config,
  engine?: Engine,
  ffmpeg = Bun.which("ffmpeg") ?? undefined,
  accel = hwaccel(c.hwaccel, ffmpeg),
): Adapters => ({
  hwaccel: accel,
  metadata: metadataFor(c),
  indexers: configIndexerSpecs(c).map(({ name, spec }) => indexerFrom(name, spec, c.indexers.trackers)),
  downloaders: present([
    c.clients.transmission && externalDownloader("transmission", c.clients.transmission),
    c.clients.qbittorrent && externalDownloader("qbittorrent", c.clients.qbittorrent),
    c.clients.builtin &&
      (engine
        ? builtinLocal(engine, c.clients.builtin)
        : builtinRemote(
            { listen: c.daemon.listen, url: localUrl(c.daemon.listen), secret: paths.cliSecret },
            c.clients.builtin,
          )),
  ]),
  players: present([c.players.jellyfin && jellyfin(c.players.jellyfin), c.players.plex && plex(c.players.plex)]),
  enrichers: buildEnrichers(c.enrich, {
    ffmpeg,
    ffprobe: Bun.which("ffprobe") ?? undefined,
    probe: ffprobe(),
    accel,
  }),
});
