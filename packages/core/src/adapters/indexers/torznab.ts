import type { Indexer, Kind, Release } from "@skoop/contract";
import { err, fail, ok, type RA } from "@skoop/std/result";
import { type HttpInit, qs } from "../http";
import { parseSize, type RssItem, rssItems } from "../rss";
import { ask, PROBE, resultCheck } from "./answer";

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
      infoHash: i.attr("infohash") || undefined,
      magnet,
      url,
    },
  ];
};

export const torznab = (name: string, cfg: { url: string; api_key: string }): Indexer => {
  const base = cfg.url.replace(/\/$/, "");
  const search = (params: Record<string, string>, init: HttpInit = {}): RA<Release[]> =>
    ask(name, `${base}/api?${qs({ apikey: cfg.api_key, t: "search", ...params })}`, { timeoutMs: 20000, ...init })
      .andThen((xml) =>
        /<(rss|channel)\b/i.test(xml)
          ? ok(xml)
          : err({ ...fail(name, "the answer is not Torznab"), code: "indexer_not_understood" }),
      )
      .map((xml) => rssItems(xml).flatMap((i) => toRelease(name, i)));
  return {
    name,
    search: (query, kind) => search({ q: query, cat: CATS[kind] }),
    // A search, not `t=caps`: that one is answered without a valid key.
    test: () => resultCheck(name, PROBE, search({ q: PROBE }, { retries: 2 })),
  };
};
