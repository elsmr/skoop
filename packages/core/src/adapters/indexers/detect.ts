// Finds out how a site answers a search: JSON or RSS, and which of its fields hold what, by what
// they are called and by what their values look like.
import { type IndexerSpec, invalid, type Release } from "@skoop/contract";
import { errAsync, fail, type Failure, lift, ok, okAsync, parseJson, type RA } from "@skoop/std/result";
import { statusOf } from "../http";
import { rssItems } from "../rss";
import { ask, seedersIn } from "./answer";
import { fill, isObject, releasesIn, str } from "./custom";
import type { Options } from "./line";

// One field over all results, empty ones left out.
type Column = { name: string; values: string[] };
type Fields = Pick<Options, "title" | "hash" | "magnet" | "link" | "size" | "seeders">;

const RELEASE =
  /\b(2160p|1080[pi]|720p|480p|[xh][ .]?26[45]|hevc|blu-?ray|web-?dl|web-?rip|hdtv|s\d{2}e\d{2}|s\d{2})\b/i;
const HASH = /^([0-9a-f]{40}|[a-z2-7]{32})$/i;
const URL_LIKE = /^(https?:\/\/|magnet:)/i;
const TORRENT_URL = /^https?:\/\/[^?]+\.torrent(\?|$)/i;

const letters = (name: string) => name.replace(/[^a-z0-9]/gi, "").toLowerCase();
const own = (name: string) => letters(name.replace(/^.*[.:]/, ""));
const share = (c: Column, is: (value: string) => boolean) => c.values.filter(is).length / c.values.length;
const all = (c: Column, is: (value: string) => boolean) => share(c, is) === 1;

// The best scoring column; of equals the first, which is the least nested one.
const best = (columns: Column[], score: (c: Column) => number) =>
  columns
    .map((c) => ({ name: c.name, score: score(c) }))
    .filter((c) => c.score > 0)
    .toSorted((a, b) => b.score - a.score)[0]?.name;

// A category, a quality or an uploader has a name too.
const OF_SOMETHING_ELSE = /categor|quality|user|uploader|tracker|group|genre|type|tag/i;
const titleScore = (c: Column) => {
  if (share(c, (x) => URL_LIKE.test(x) || HASH.test(x) || /^[\d.]+$/.test(x)) > 0.5) return 0;
  const called = /^(title|name|(release|torrent|raw|file)_?(title|name))$/.test(own(c.name));
  if (OF_SOMETHING_ELSE.test(c.name)) return 0;
  const like = share(c, (x) => RELEASE.test(x));
  return called ? 2 + like : like >= 0.5 ? like : 0;
};
const linkScore = (c: Column) =>
  !all(c, (x) => /^https?:\/\//i.test(x))
    ? 0
    : all(c, (x) => TORRENT_URL.test(x))
      ? 2
      : /(download|enclosure|dl)(url|link|uri)?$|torrent(file)?(url|link|uri|file)?$/.test(letters(c.name))
        ? 1
        : 0;
// A bare number under a megabyte is in some other unit; no size beats a wrong one, which would fail
// every bitrate window.
const sizeScore = (c: Column) =>
  !/(size|bytes|length)(in)?(b|bytes)?$/.test(own(c.name))
    ? // One letter says little, so most values have to be the size of a release.
      /^(s|sz)$/.test(own(c.name)) &&
      all(c, (x) => /^\d+$/.test(x) || /^\s*\d+(\.\d+)?\s*[kmgt]i?b\s*$/i.test(x)) &&
      share(c, (x) => !/^\d+$/.test(x) || Number(x) >= 1e7) > 0.5
      ? 0.5
      : 0
    : all(c, (x) => /^\d+$/.test(x)) && c.values.some((x) => Number(x) >= 1e6)
      ? 2
      : all(c, (x) => /^\s*\d+(\.\d+)?\s*([kmgt]i?b|b)\s*$/i.test(x))
        ? 1
        : 0;
const SEEDERS = /^(num|total)?seed(er)?s?(count|num|total)?$/;
// Beside its leechers only: `s` and `se` may as well be a season.
const SHORT_SEEDERS = /^(s|se|sd|sds)$/;
const LEECHERS = /^(l|le|lc|lch|pe|leech(er)?s?)$/;
const isCount = (x: string) => /^\d{1,6}$/.test(x);
const seedersScore = (c: Column, columns: Column[]) =>
  share(c, (x) => seedersIn(x) !== undefined) >= 0.5 && (SEEDERS.test(own(c.name)) || SEEDERS.test(letters(c.name)))
    ? 2
    : SHORT_SEEDERS.test(own(c.name)) &&
        all(c, isCount) &&
        columns.some((l) => LEECHERS.test(own(l.name)) && all(l, isCount))
      ? 1
      : 0;

const fieldsOf = (columns: Column[]): Fields => ({
  title: best(columns, titleScore),
  hash: best(columns, (c) => (all(c, (x) => HASH.test(x)) ? (/hash|btih/.test(own(c.name)) ? 2 : 1) : 0)),
  magnet: best(columns, (c) => (all(c, (x) => /^magnet:\?/i.test(x)) ? 1 : 0)),
  link: best(columns, linkScore),
  size: best(columns, sizeScore),
  seeders: best(columns, (c) => seedersScore(c, columns)),
});
const located = (f: Fields) => f.hash !== undefined || f.magnet !== undefined || f.link !== undefined;

const columnsOf = (items: [string, string][][]): Column[] =>
  [...Map.groupBy(items.flat(), ([name]) => name)].map(([name, cells]) => ({ name, values: cells.map(([, x]) => x) }));

// ---- JSON ------------------------------------------------------------------

// A mapping reaches a field by a dot path, so a key with a dot in it is out of reach.
const reachable = (x: object) => Object.entries(x).filter(([k]) => !k.includes("."));

const cells = (item: object, path = "", depth = 0): [string, string][] =>
  reachable(item)
    .toSorted(([, a], [, b]) => Number(isObject(a)) - Number(isObject(b)))
    .flatMap(([k, x]): [string, string][] => {
      if (isObject(x)) return Array.isArray(x) || depth > 2 ? [] : cells(x, `${path}${k}.`, depth + 1);
      const text = str(x);
      return text ? [[path + k, text]] : [];
    });

type Found = { items: string | undefined; count: number; fields: Fields };
const isResults = (l: Found) => /(result|torrent|item|release|hit|data)[^.]*$/i.test(l.items ?? "results");
const lists = (x: unknown, path: string[] = []): Found[] => {
  if (Array.isArray(x)) {
    const items = x.filter(isObject);
    const fields = fieldsOf(columnsOf(items.slice(0, 100).map((i) => cells(i))));
    return [{ items: path.length ? path.join(".") : undefined, count: items.length, fields }];
  }
  return isObject(x) && path.length < 5 ? reachable(x).flatMap(([k, y]) => lists(y, [...path, k])) : [];
};

const inJson = (body: unknown, options: Options): Found | "empty" | undefined => {
  const found = lists(body).filter((l) => options.items === undefined || l.items === options.items);
  const ranked = found
    .filter((l) => l.count > 0)
    .map((l) => ({ ...l, fields: { ...l.fields, ...options } }))
    .toSorted(
      (a, b) =>
        Number(located(b.fields)) - Number(located(a.fields)) ||
        Number(isResults(b)) - Number(isResults(a)) ||
        b.count - a.count,
    );
  const whole = ranked.find((l) => l.fields.title !== undefined && located(l.fields));
  const none = found.some((l) => l.count === 0 && isResults(l));
  // Other lists, of what is popular say, answer no search.
  return whole && (isResults(whole) || !none) ? whole : found.some((l) => l.count === 0) ? "empty" : ranked[0];
};

// ---- RSS -------------------------------------------------------------------

const inRss = (xml: string, options: Options): Fields | "empty" => {
  const items = rssItems(xml).slice(0, 100);
  if (!items.length) return "empty";
  const names = new Set(
    [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)]
      .slice(0, 100)
      .flatMap(([, item = ""]) => [
        ...item.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "").matchAll(/<([a-z_][\w:.-]*)[\s>]/gi),
      ])
      .flatMap(([, name]) => (name === undefined ? [] : [name])),
  );
  const cellsOf = (get: (name: string) => string | undefined) =>
    [...names].flatMap((name): [string, string][] => {
      const text = get(name);
      return text ? [[name, text]] : [];
    });
  const f = fieldsOf(columnsOf(items.map((i) => cellsOf(i.get))));
  // What the RSS reader finds unasked stays out of the mapping, unless it is only a link to a page.
  const magnet = items.some((i) => [i.enclosure, i.link, i.attr("magneturl")].some((x) => x?.startsWith("magnet:")));
  const enclosed = items.some((i) => i.enclosure?.startsWith("http"));
  return {
    title: f.title === "title" ? undefined : f.title,
    hash: items.some((i) => i.attr("infohash") !== undefined) ? undefined : f.hash,
    magnet: magnet ? undefined : f.magnet,
    link: enclosed ? undefined : f.link,
    size: f.size === "size" ? undefined : f.size,
    seeders: f.seeders,
    ...options,
  };
};
const rssLocated = (xml: string, f: Fields) =>
  located(f) ||
  rssItems(xml).some(
    (i) =>
      i.enclosure !== undefined ||
      i.link?.startsWith("magnet:") ||
      TORRENT_URL.test(i.link ?? "") ||
      i.attr("infohash") !== undefined ||
      i.attr("magneturl") !== undefined,
  );

// ---- both ------------------------------------------------------------------

// `spec` is as far as it got when `problem` says it is not enough: a start for the form.
export type Detected = { spec?: IndexerSpec; releases: Release[]; problem?: Failure };

const problem = (code: string, message: string, params: Failure["params"] = {}): Failure => ({
  ...fail("invalid", message),
  code,
  params,
});

export const detect = (
  name: string,
  { url, word, options, retries = 2 }: { url: string; word: string; options: Options; retries?: number },
): RA<Detected> => {
  const specOf = (format: "json" | "rss", fields: Options) => ({
    kind: "custom" as const,
    kinds: ["movie" as const, "series" as const],
    trackers: [],
    ...fields,
    url,
    format,
  });
  const judged = (spec: ReturnType<typeof specOf>, body: string, enough: boolean) =>
    releasesIn(name, spec, body).map((releases): Detected =>
      enough && releases.length
        ? { spec, releases }
        : {
            spec,
            releases: [],
            problem: problem("indexer_no_fields", "it answers, but which fields hold the title and torrent is unclear"),
          },
    );
  const empty = okAsync<Detected>({
    releases: [],
    problem: problem("indexer_no_sample", `no results for "${word}" to learn its fields from`, { word }),
  });
  const unknown = okAsync<Detected>({
    releases: [],
    problem: problem("indexer_not_understood", "the answer is neither JSON results nor RSS"),
  });
  return ask(name, fill({ url, cat: options.cat }, word, options.kinds?.[0] ?? "movie"), {
    timeoutMs: 20000,
    retries,
    headers: { Accept: "application/json, application/rss+xml;q=0.9, application/xml;q=0.8, */*;q=0.5" },
  }).andThen((body): RA<Detected> => {
    if (/<(rss|rdf:RDF)\b/i.test(body.slice(0, 2000))) {
      const fields = inRss(body, options);
      return fields === "empty" ? empty : lift(judged(specOf("rss", fields), body, rssLocated(body, fields)));
    }
    return parseJson(body)
      .orElse(() => ok(undefined))
      .asyncAndThen((json) => {
        const found = inJson(json, options);
        if (found === undefined) return unknown;
        if (found === "empty") return empty;
        const { items, fields } = found;
        return lift(judged(specOf("json", { ...fields, items }), body, fields.title !== undefined && located(fields)));
      });
  });
};

// ---- an address without a search -------------------------------------------

const NONSENSE = "zqxjkvwpb";

// The site is there and lets us in, so another parameter may do better.
const onlyThisOne = (f: Failure) =>
  f.code !== "indexer_unreachable" && [undefined, 400, 404, 422].includes(statusOf(f));

// The first of `urls` that searches. A site that ignores a parameter answers with its latest list, so
// the titles have to hold the word, and a nonsense word must not bring the same ones.
export const guess = (
  name: string,
  { urls: [url, ...urls], word, options }: { urls: string[]; word: string; options: Options },
): RA<Detected> => {
  if (url === undefined)
    return errAsync(
      invalid(`no search in this address: search the site for ${word} and copy that address`, "indexer_no_query"),
    );
  const next = () => guess(name, { urls, word, options });
  const answer = (to: string) =>
    detect(name, { url, word: to, options, retries: 1 }).orElse((f): RA<Detected> =>
      onlyThisOne(f) ? okAsync({ releases: [] }) : errAsync(f),
    );
  return answer(word).andThen((found): RA<Detected> => {
    const titles = found.releases.map((r) => r.title);
    const holding = titles.filter((t) => t.toLowerCase().includes(word.toLowerCase()));
    if (!holding.length || holding.length * 2 < titles.length) return next();
    return answer(NONSENSE).andThen(({ releases }) =>
      releases.some((r) => titles.includes(r.title)) ? next() : okAsync(found),
    );
  });
};
