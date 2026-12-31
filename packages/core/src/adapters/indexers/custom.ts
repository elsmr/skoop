import type { Indexer, Kind, Release } from "@skoop/contract";
import type { HttpInit } from "../http";
import { parseSize, rssItems } from "../rss";
import { fail, ok, okAsync, parseJson, type R, type RA } from "@skoop/std/result";
import { ask, PROBE, resultCheck, seedersIn } from "./answer";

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

export const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object";

// "a.b.c" into a parsed JSON body; undefined on any miss.
const pick = (obj: unknown, path?: string): unknown =>
  path === undefined ? obj : path.split(".").reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), obj);

export const str = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" ? String(x) : undefined);

type Fields = { title?: string; hash?: string; magnet?: string; link?: string; size?: string; seeders?: string };

const toRelease = (name: string, cfg: CustomIndexer, f: Fields): Release[] => {
  const magnet =
    f.magnet ?? (f.hash && f.hash.length >= 32 ? magnetFor(f.hash, f.title ?? "", cfg.trackers) : undefined);
  if (!f.title || (!magnet && !f.link)) return [];
  return [
    {
      indexer: name,
      title: f.title,
      infoHash: f.hash || undefined,
      magnet,
      url: f.link,
      sizeBytes: parseSize(f.size),
      seeders: seedersIn(f.seeders),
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
    const places = [i.enclosure, i.link];
    const link = cfg.link ? i.get(cfg.link) : places.find((x) => x?.startsWith("http"));
    const magnet = cfg.magnet
      ? i.get(cfg.magnet)
      : (places.find((x) => x?.startsWith("magnet:")) ?? i.attr("magneturl"));
    const infohash = i.attr("infohash");
    const releases = toRelease(name, cfg, {
      title: cfg.title ? i.get(cfg.title) : i.title,
      hash: cfg.hash ? i.get(cfg.hash) : link || magnet ? undefined : infohash,
      magnet,
      link,
      size: cfg.size ? i.get(cfg.size) : (i.size ?? i.attr("size")),
      seeders: cfg.seeders ? i.get(cfg.seeders) : i.attr("seeders"),
    });
    // Beside a .torrent the attribute only names it: a magnet made of it would lack a private site's tracker.
    return releases.map((r) => ({ ...r, infoHash: r.infoHash || infohash || undefined }));
  });

// The releases in an answer, read by the indexer's mapping.
export const releasesIn = (name: string, cfg: CustomIndexer, body: string): R<Release[]> =>
  cfg.format === "json"
    ? parseJson(body, name)
        // The parser quotes the body, which may repeat the API key.
        .mapErr(() => ({ ...fail(name, "the answer is not JSON"), code: "indexer_not_understood" }))
        .map((x) => fromJson(name, cfg, x))
    : ok(fromRss(name, cfg, body));

// Without a category what held it goes too, `cat={cat}`, `:category:{cat}` or `/{cat}`: given an empty
// one, some sites answer with a web page.
const withoutCat = (url: string) => {
  const [base = "", ...rest] = url.split("?");
  const pairs = rest.join("?").split("&");
  const path = base
    .replace(/:[^/:{}]+:\{cat\}/, "")
    .replace(/[^/:{}]+:\{cat\}:/, "")
    .replace(/\/[^/{}]*\{cat\}[^/{}]*(?=\/|$)/, "")
    .replace("{cat}", "");
  const query = pairs.filter((p) => !p.includes("{cat}")).join("&");
  return query ? `${path}?${query}` : path;
};

export const fill = (cfg: Pick<CustomIndexer, "url" | "cat">, query: string, kind: Kind) => {
  const cat = cfg.cat?.[kind];
  const url = cat || !cfg.url.includes("{cat}") ? cfg.url : withoutCat(cfg.url);
  return url.replace("{query}", encodeURIComponent(query)).replace("{cat}", encodeURIComponent(cat ?? ""));
};

export const custom = (name: string, cfg: CustomIndexer): Indexer => {
  const fetch = (query: string, kind: Kind, init: HttpInit = {}): RA<Release[]> =>
    ask(name, fill(cfg, query, kind), {
      ...init,
      ...(cfg.format === "json" && { headers: { Accept: "application/json" } }),
    }).andThen((body) => releasesIn(name, cfg, body));
  return {
    name,
    search: (query, kind) => (cfg.kinds.includes(kind) ? fetch(query, kind) : okAsync([])),
    test: () => resultCheck(name, PROBE, fetch(PROBE, cfg.kinds[0] ?? "movie", { retries: 2 })),
  };
};
