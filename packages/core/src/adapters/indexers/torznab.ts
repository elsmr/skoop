import type { Indexer, Kind, Release } from "@skoop/contract";
import { toCheck } from "../check";
import { getText, qs } from "../http";
import { parseSize, type RssItem, rssItems } from "../rss";

// Newznab category ids, shared by Torznab: 2000 movies, 5000 TV.
const CATS: Record<Kind, string> = { movie: "2000", series: "5000" };

const toRelease = (name: string, i: RssItem): Release[] => {
  const magnet = i.attr("magneturl") ?? (i.link?.startsWith("magnet:") ? i.link : undefined);
  const url = i.enclosure ?? (i.link?.startsWith("http") ? i.link : undefined);
  if (!i.title || (!magnet && !url)) return [];
  const seeders = i.attr("seeders");
  return [
    {
      indexer: name,
      title: i.title,
      sizeBytes: parseSize(i.size ?? i.attr("size")),
      seeders: seeders === undefined ? undefined : Number(seeders),
      infoHash: i.attr("infohash"),
      magnet,
      url,
    },
  ];
};

export const torznab = (name: string, cfg: { url: string; api_key: string }): Indexer => {
  const base = cfg.url.replace(/\/$/, "");
  const call = (params: Record<string, string | number>) =>
    getText(name, `${base}/api?${qs({ apikey: cfg.api_key, ...params })}`, { timeoutMs: 20000 });
  return {
    name,
    search: (query, kind) =>
      call({ t: "search", q: query, cat: CATS[kind] }).map((xml) => rssItems(xml).flatMap((i) => toRelease(name, i))),
    test: () => toCheck(name, call({ t: "caps" }), (xml) => (/<caps/i.test(xml) ? "caps ok" : "unexpected response")),
  };
};
