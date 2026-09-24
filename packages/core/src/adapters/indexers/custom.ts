import * as v from "valibot";
import type { Indexer, Kind, Release } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, getText } from "../http";
import { parseSize, rssItems } from "../rss";
import { okAsync } from "@skoop/std/result";

export type CustomIndexer = {
  url: string;
  format: "json" | "rss";
  kinds: Kind[];
  cat?: Partial<Record<Kind, string>>;
  trackers: string[];
  items?: string;
  title?: string;
  hash?: string;
  magnet?: string;
  link?: string;
  size?: string;
  seeders?: string;
};

const magnetFor = (hash: string, name: string, trackers: string[]) =>
  [
    `magnet:?xt=urn:btih:${hash}`,
    `dn=${encodeURIComponent(name)}`,
    ...trackers.map((t) => `tr=${encodeURIComponent(t)}`),
  ].join("&");

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object";

// "a.b.c" into a parsed JSON body; undefined on any miss.
const pick = (obj: unknown, path?: string): unknown =>
  path === undefined ? obj : path.split(".").reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), obj);

const str = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" ? String(x) : undefined);

type Fields = { title?: string; hash?: string; magnet?: string; link?: string; size?: string; seeders?: string };

const toRelease = (name: string, cfg: CustomIndexer, f: Fields): Release[] => {
  const magnet =
    f.magnet ?? (f.hash && f.hash.length >= 32 ? magnetFor(f.hash, f.title ?? "", cfg.trackers) : undefined);
  if (!f.title || (!magnet && !f.link)) return [];
  return [
    {
      indexer: name,
      title: f.title,
      infoHash: f.hash,
      magnet,
      url: f.link,
      sizeBytes: parseSize(f.size),
      seeders: f.seeders === undefined ? undefined : Number(f.seeders),
    },
  ];
};

const fromJson = (name: string, cfg: CustomIndexer, body: unknown): Release[] => {
  const items = pick(body, cfg.items);
  if (!Array.isArray(items)) return [];
  return items.flatMap((i) =>
    toRelease(name, cfg, {
      title: str(pick(i, cfg.title ?? "title")),
      hash: str(pick(i, cfg.hash)),
      magnet: str(pick(i, cfg.magnet)),
      link: str(pick(i, cfg.link)),
      size: str(pick(i, cfg.size)),
      seeders: str(pick(i, cfg.seeders)),
    }),
  );
};

const fromRss = (name: string, cfg: CustomIndexer, xml: string): Release[] =>
  rssItems(xml).flatMap((i) => {
    const link = cfg.link ? i.get(cfg.link) : (i.enclosure ?? (i.link?.startsWith("http") ? i.link : undefined));
    const magnet = cfg.magnet ? i.get(cfg.magnet) : i.link?.startsWith("magnet:") ? i.link : undefined;
    return toRelease(name, cfg, {
      title: cfg.title ? i.get(cfg.title) : i.title,
      hash: cfg.hash ? i.get(cfg.hash) : undefined,
      magnet,
      link,
      size: cfg.size ? i.get(cfg.size) : i.size,
      seeders: cfg.seeders ? i.get(cfg.seeders) : i.attr("seeders"),
    });
  });

const fill = (cfg: CustomIndexer, query: string, kind: Kind) =>
  cfg.url.replace("{query}", encodeURIComponent(query)).replace("{cat}", encodeURIComponent(cfg.cat?.[kind] ?? ""));

export const custom = (name: string, cfg: CustomIndexer): Indexer => {
  const fetch = (query: string, kind: Kind) =>
    cfg.format === "json"
      ? getJson(name, fill(cfg, query, kind), v.unknown()).map((body) => fromJson(name, cfg, body))
      : getText(name, fill(cfg, query, kind)).map((xml) => fromRss(name, cfg, xml));
  return {
    name,
    search: (query, kind) => (cfg.kinds.includes(kind) ? fetch(query, kind) : okAsync([])),
    test: () => toCheck(name, fetch("test", cfg.kinds[0] ?? "movie"), (rs) => `${rs.length} results for "test"`),
  };
};
