// An indexer as one line of text: its search URL, then after a # what the URL does not say, as
// `key=value&…`. `format` in there marks a line that says everything, as exports do.
import { type CustomIndexerConfig, HIDDEN, IndexerSpec, type IndexerEntry, invalid, parse } from "@skoop/contract";
import { err, ok, type R } from "@skoop/std/result";
import { qs } from "../http";
import { PROBE } from "./answer";

const FIELDS = ["items", "title", "hash", "magnet", "link", "size", "seeders"] as const;
const KEYS = new Set<string>([...FIELDS, "name", "enabled", "format", "kinds", "cat.movie", "cat.series", "tracker"]);

// Names are for URLs and the CLI; one from config.toml may be anything, so it is made to fit.
export const named = (text: string) =>
  text
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^[-_]+/, "")
    .slice(0, 40) || "indexer";

export type Options = Partial<Pick<CustomIndexerConfig, (typeof FIELDS)[number] | "kinds" | "cat" | "trackers">>;
export type Line = {
  name?: string;
  enabled?: boolean;
  // `complete`: spelled out by its fragment, to be saved whether or not it answers now.
  // `known`: a Torznab URL, which has one shape. `found`: a search URL whose answer has to be looked at.
  // `unsearched`: nothing in it is a search, so `urls` are the guesses to try.
} & (
  | { state: "complete" | "known"; spec: IndexerSpec }
  | { state: "found"; url: string; word: string; options: Options }
  | { state: "unsearched"; urls: string[]; word: string; options: Options }
);

const DEFAULT_KINDS = "movie,series";

export const lineOf = ({ name, enabled, spec }: Pick<IndexerEntry, "name" | "enabled" | "spec">): string => {
  const url = spec.url.replace(/#.*$/, "");
  const about = { name, enabled: enabled ? undefined : false };
  if (spec.kind === "torznab")
    return `${url.replace(/\/$/, "")}/api?${qs({ apikey: spec.api_key })}#${qs({ ...about, format: "torznab" })}`;
  const kinds = spec.kinds.join(",");
  const options = qs({
    ...about,
    format: spec.format,
    kinds: kinds === DEFAULT_KINDS ? undefined : kinds,
    "cat.movie": spec.cat?.movie,
    "cat.series": spec.cat?.series,
    ...Object.fromEntries(FIELDS.map((f) => [f, spec[f]])),
  });
  return `${url}#${[options, ...spec.trackers.map((tracker) => qs({ tracker }))].join("&")}`;
};

const param = (url: string, name: string) =>
  [...new URL(url).searchParams].find(([k]) => k.toLowerCase() === name)?.[1];

const torznabSpec = (url: string, api_key: string): IndexerSpec => ({
  kind: "torznab",
  url: url.replace(/\?.*$/, "").replace(/\/(api\/?)?$/, ""),
  api_key,
});

// What sites call the parameter that holds the search, likeliest first.
const SEARCH = ["q", "query", "search", "keyword", "keywords", "term", "searchterm", "search_query", "text", "s"];
// `search=1` and `s=seeders` are switches and orders, not searches.
const SWITCH =
  /^([01]|true|false|yes|no|on|off|asc|desc|seed(er)?s|leech(er)?s|size|date|added|time|latest|name|title)$/i;

// Where other programs' search addresses have the word.
const SLOT = /\{(query|q|search|searchterms?|keywords?|terms?)\}|%s/i;

// In a path: `/keywords:dune:format:json/` and `/search/dune/`.
const PAIR = /([/:](?:keywords?|query|q|search|searchterm|term):)([^/:]+)/i;
const SEGMENT =
  /(\/(?:search|query|keywords?|find|q)\/(?:(?:all|api|json|rss|xml|torrents?|movies?|tv|series)\/)*)([^/]+)/i;
const NOT_A_WORD = /^(all|api|json|rss|xml|torrents?|movies?|tv|series|advanced|index(\.\w+)?|\w+\.php)$/i;
// Searched for because a page said to, so it is the search word wherever it stands.
const PROBED = new RegExp(`((?<!quality|resolution|res|format)[/=:])(${PROBE})(?=[/:&]|$)`, "i");

const slottedIn = (text: string, places: RegExp[]): { url: string; word: string } | undefined => {
  const [found] = places.flatMap((place) => {
    const [, before = "", raw = ""] = place.exec(text) ?? [];
    const word = new URLSearchParams(`k=${raw}`).get("k")?.trim();
    return word && !SWITCH.test(word) && !NOT_A_WORD.test(word)
      ? [{ url: text.replace(place, () => `${before}{query}`), word }]
      : [];
  });
  return found;
};

// Only these: an empty `quality=` filled with the probe word would look like a search that works.
const GUESSES = ["q", "query", "search"];
const guesses = (url: string) => {
  const joint = !url.includes("?") ? "?" : /[?&]$/.test(url) ? "" : "&";
  return GUESSES.filter((k) => param(url, k) === undefined).map((k) => `${url}${joint}${k}={query}`);
};

// The URL with {query} where its search word is, and that word: it had results for whoever copied it.
const slotted = (url: string): { url: string; word: string } | undefined => {
  if (SLOT.test(url)) return { url: url.replace(SLOT, "{query}"), word: PROBE };
  const [base = "", ...rest] = url.split("?");
  const pairs = rest.join("?").split("&");
  const keys = pairs.map((p) => p.replace(/=.*$/, "").toLowerCase());
  const key = SEARCH.find(
    (k) => keys.includes(k) && (k === "q" || k === "query" || !SWITCH.test(param(url, k)?.trim() ?? "")),
  );
  if (key === undefined) {
    const { origin } = new URL(url);
    const path = slottedIn(base.slice(origin.length), [PAIR, SEGMENT]);
    return path
      ? { ...path, url: [base.slice(0, origin.length) + path.url, ...rest].join("?") }
      : slottedIn(url, [PROBED]);
  }
  const at = keys.indexOf(key);
  const word = param(url, key)?.trim();
  return {
    url: `${base}?${pairs.with(at, `${pairs[at]?.replace(/=.*$/, "")}={query}`).join("&")}`,
    word: word ? word : PROBE,
  };
};

const kindsIn = (text: string) =>
  text
    .toLowerCase()
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);

const optionsOf = (given: URLSearchParams): Options => {
  const kinds = given.get("kinds");
  const [movie, series] = [given.get("cat.movie") ?? undefined, given.get("cat.series") ?? undefined];
  const trackers = given.getAll("tracker");
  return {
    ...Object.fromEntries(FIELDS.flatMap((f) => (given.has(f) ? [[f, given.get(f) ?? ""]] : []))),
    ...(kinds !== null && { kinds: kindsIn(kinds).flatMap((k) => (k === "movie" || k === "series" ? [k] : [])) }),
    ...((movie !== undefined || series !== undefined) && { cat: { movie, series } }),
    ...(trackers.length && { trackers }),
  };
};

const FUNCTIONS = /^(search|caps|tvsearch|movie|music|audio|book)$/i;

export const parseLine = (line: string): R<Line> => {
  const [address = "", ...after] = line.trim().split("#");
  const url = address
    .trim()
    .replace(/%7B(\w+)%7D/gi, "{$1}")
    .replace(/\{cat\}/i, "{cat}");
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url))
    return err(invalid("a line starts with http:// or https://", "indexer_bad_url"));
  // As copied from the page or the API, which leave the keys out.
  if (line.includes(HIDDEN))
    return err(invalid(`${HIDDEN} stands where the key was: type the key there`, "indexer_key_missing"));
  // A `#top` or `#/search?q=x` came with the address; only `key=value` is meant for Skoop.
  const fragment = after.join("#");
  const given = new URLSearchParams(/^[\w.]+=/.test(fragment) ? fragment : "");
  const kind = kindsIn(given.get("kinds") ?? "").find((k) => k !== "movie" && k !== "series");
  const odd = [...given.keys()].find((k) => !KEYS.has(k)) ?? (kind === undefined ? undefined : `kinds=${kind}`);
  if (odd !== undefined) return err(invalid(`'${odd}' after the # is not a field`, "indexer_bad_option", { key: odd }));
  const name = given.get("name");
  const about = {
    name: name === null ? undefined : named(name),
    enabled: given.has("enabled") ? given.get("enabled") !== "false" : undefined,
  };
  const format = given.get("format");
  const options = optionsOf(given);
  if (format !== null && format !== "torznab")
    return parse(
      "invalid",
      IndexerSpec,
    )({ kind: "custom", ...options, url, format }).map((spec) => ({
      ...about,
      state: "complete",
      spec,
    }));
  const key = param(url, "apikey");
  const slot = slotted(url);
  const torznab = /\/(torznab|newznab)(\/|$)/i.test(new URL(url).pathname);
  // A JSON API may take an `apikey` too; only Torznab has nothing else to say, or one of its functions in `t`.
  if (format === "torznab" || (key !== undefined && (torznab || !slot || FUNCTIONS.test(param(url, "t") ?? ""))))
    return key === undefined
      ? err(invalid("a Torznab address needs its API key: …/api?apikey=…", "indexer_needs_key"))
      : ok({ ...about, state: format === "torznab" ? "complete" : "known", spec: torznabSpec(url, key) });
  // Prowlarr's own link, http://host:9696/1/api, says neither Torznab nor that it needs a key.
  const prowlarr = /\/\d+\/api\/?$/.test(new URL(url).pathname) && !url.includes("?");
  if (!slot)
    return torznab || prowlarr
      ? err(invalid("a Torznab address needs its API key: …/api?apikey=…", "indexer_needs_key"))
      : ok({ ...about, state: "unsearched", urls: guesses(url), word: PROBE, options });
  return ok({ ...about, state: "found", ...slot, options });
};

// What to call a new one: the name it came with, else Jackett's own id for it, else its site.
export const nameFor = ({ name, spec }: { name?: string; spec: IndexerSpec }, taken: Set<string>): string => {
  const url = new URL(spec.url.replaceAll(/\{(query|cat)\}/g, "x"));
  const labels = url.hostname.split(".").filter((l) => !/^(www|api|rss|feeds?)$/i.test(l));
  const numeric = /^[\d.]+$|^\[|^localhost$/.test(url.hostname);
  const site = numeric ? spec.kind : labels.length > 1 ? labels.slice(0, -1).join("-") : (labels[0] ?? "");
  const base = name ?? named(/\/indexers\/(?!all\/)([^/]+)/.exec(url.pathname)?.[1] ?? site);
  const free = (n: number): string => {
    const next = n === 1 ? base : `${base.slice(0, 36)}-${n}`;
    return taken.has(next) ? free(n + 1) : next;
  };
  return free(1);
};
