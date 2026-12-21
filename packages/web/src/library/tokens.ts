import type { WatchState } from "@skoop/contract";
import {
  type facets,
  IMDB_MIN,
  matching,
  NO_FILTERS,
  RESOLUTIONS,
  RUNTIMES,
  type Tab,
  type Watch,
} from "@/library/filters";
import { type Title } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { libraryPath, parseLibrary } from "@/routes";
import { language } from "@/shared/languages";

type Facets = ReturnType<typeof facets>;
// A word the search field reads as a filter. `key` is a shelf URL param
// (`routes.ts` parseLibrary), or "tab" for which shelf; one-value keys keep the last word.
type Token = { key: string; value: string; label: string };
export type Span = { from: number; to: number };
// `used` labels every token; `params` the filters among them, for the URL;
// `spans` where the field shows them; `pending` a qualifier still without its value.
export type Tokens = { tab: Tab; used: string[]; params: Token[]; rest: string; spans: Span[]; pending: boolean };

const ONE_VALUE = new Set(["tab", "watch", "runtime", "hdr", "active", "imdb", "lang", "cast", "director"]);

const decadeToken = (w: string): Token | undefined => {
  const decade = /^(19|20)?(\d)0s$/.exec(w);
  if (!decade?.[2]) return undefined;
  const d = `${decade[1] ?? (Number(decade[2]) < 3 ? "20" : "19")}${decade[2]}0s`;
  return { key: "decade", value: d, label: d };
};
const tabToken = (w: string): Token | undefined =>
  ["movies", "movie", "films", "film"].includes(w)
    ? { key: "tab", value: "movie", label: msg.search_tok_films() }
    : ["series", "shows", "show", "tv"].includes(w)
      ? { key: "tab", value: "series", label: msg.search_tok_series() }
      : undefined;
const tabOf = (v: string | undefined): Tab => (v === "movie" || v === "series" ? v : "all");
const WATCH_LABEL: Record<Watch, () => string> = {
  unwatched: msg.search_tok_unwatched,
  progress: msg.search_tok_progress,
  watched: msg.search_tok_watched,
};
const isToken = (w: string): Token | undefined =>
  w === "unwatched" || w === "progress" || w === "watched"
    ? { key: "watch", value: w, label: WATCH_LABEL[w]() }
    : w === "downloading"
      ? { key: "active", value: "1", label: msg.search_tok_downloading() }
      : undefined;
const resToken = (w: string): Token | undefined => {
  const r = RESOLUTIONS.find((x) => x.id === w || x.label.toLowerCase() === w || (w === "uhd" && x.id === "2160p"));
  return r && { key: "res", value: r.id, label: r.label };
};

const word = (w: string, genres: readonly string[]): Token | undefined => {
  const genre = w.length >= 3 ? genres.find((g) => g.toLowerCase().startsWith(w)) : undefined;
  if (genre) return { key: "genre", value: genre, label: genre };
  if (w === "unseen") return isToken("unwatched");
  if (w === "seen") return isToken("watched");
  if (w === "short" || w === "quick")
    return { key: "runtime", value: "short", label: RUNTIMES.find((r) => r.id === "short")?.label() ?? w };
  if (w === "hdr") return { key: "hdr", value: "1", label: "HDR" };
  if (w === "4k" || w === "uhd") return resToken(w);
  return decadeToken(w) ?? isToken(w) ?? tabToken(w);
};

// The library's spelling of a value typed in any case, else as typed.
const canon = (names: readonly string[], v: string) => names.find((n) => n.toLowerCase() === v.toLowerCase()) ?? v;

// GitHub-style `key:value`. The keys a user types, each read into a shelf param.
const QUALIFIERS: Record<string, (v: string, lib: Facets) => Token | undefined> = {
  genre: (v, lib) => {
    const g = canon(lib.genres, v);
    return { key: "genre", value: g, label: g };
  },
  decade: (v) => decadeToken(v.toLowerCase()),
  lang: (v, lib) => {
    const l = canon(lib.languages, v);
    return { key: "lang", value: l, label: language(l) ?? l };
  },
  rating: (v) => {
    const n = Number(/^>?=?(.+)$/.exec(v)?.[1]);
    return n > 0 && n <= 10 ? { key: "imdb", value: String(n), label: msg.imdb_min({ min: n }) } : undefined;
  },
  imdb: (v, lib) => QUALIFIERS.rating?.(v, lib),
  cast: (v, lib) => {
    const p = canon(lib.cast, v);
    return { key: "cast", value: p, label: p };
  },
  director: (v, lib) => {
    const p = canon(lib.directors, v);
    return { key: "director", value: p, label: p };
  },
  is: (v) => isToken(v.toLowerCase()),
  type: (v) => tabToken(v.toLowerCase()),
  res: (v) => resToken(v.toLowerCase()),
};
const KEYS = Object.keys(QUALIFIERS);

// A run of non-space, where a quote holds spaces until it closes or the text ends.
const SEGMENT = /(?:[^\s"]+|"[^"]*"?)+/g;
const QUALIFIER = /^(-?)([a-z]+):(.*)$/is;
type Segment = Span & { text: string };
const segments = (q: string): Segment[] =>
  [...q.matchAll(SEGMENT)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
// `"Ines Varga"` → Ines Varga; `closed` is false while the quote is still open.
const unquote = (v: string) =>
  v.startsWith('"')
    ? { v: v.slice(1).replace(/"$/, ""), closed: v.length > 1 && v.endsWith('"') }
    : { v, closed: true };

type Read = { token?: Token; pending?: boolean };
const read = (text: string, lib: Facets): Read => {
  const m = QUALIFIER.exec(text);
  const qualify = m?.[2] ? QUALIFIERS[m[2].toLowerCase()] : undefined;
  if (!m || !qualify) return text.includes('"') ? {} : { token: word(text.toLowerCase(), lib.genres) };
  const negated = m[1] === "-";
  if (negated && m[2]?.toLowerCase() !== "genre") return {};
  const { v, closed } = unquote(m[3] ?? "");
  if (!v || !closed) return { pending: true };
  // A value the key cannot read yet (`decade:20`) is still being typed.
  const token = qualify(v, lib);
  if (!token) return { pending: true };
  return {
    token: negated ? { key: "nogenre", value: token.value, label: msg.search_tok_not({ genre: token.label }) } : token,
  };
};

// "thriller 2020s unwatched north" → Thriller, 2020s and unwatched as shelf
// filters, "north" left over as the title search; `genre:Drama cast:"Mara Okafor"` likewise.
export const parseTokens = (q: string, lib: Facets): Tokens => {
  const all = segments(q).map((s) => ({ ...s, ...read(s.text, lib) }));
  const tokens = all
    .flatMap(({ token }) => (token ? [token] : []))
    .filter((t, i, ts) =>
      ONE_VALUE.has(t.key)
        ? !ts.slice(i + 1).some((u) => u.key === t.key)
        : ts.findIndex((u) => u.key === t.key && u.value === t.value) === i,
    );
  return {
    tab: tabOf(tokens.find((t) => t.key === "tab")?.value),
    used: tokens.map((t) => t.label),
    params: tokens.filter((t) => t.key !== "tab"),
    rest: all.flatMap((s) => (s.token || s.pending ? [] : [unquote(s.text).v])).join(" "),
    spans: all.flatMap(({ from, to, token }) => (token ? [{ from, to }] : [])),
    pending: all.some((s) => s.pending),
  };
};

// The shelf with exactly these filters, the leftover words as its title search.
export const shelfPath = ({ tab, params, rest }: Pick<Tokens, "tab" | "params" | "rest">) => {
  const p = new URLSearchParams(params.map((t) => [t.key, t.value]));
  if (rest) p.set("q", rest);
  const s = p.toString();
  return libraryPath({ tab, f: NO_FILTERS, sort: "title", q: "" }) + (s ? `?${s}` : "");
};

// What each key offers after its colon, as typed values with what to show for them.
const values = (key: string, lib: Facets): { value: string; label: string }[] => {
  const same = (xs: readonly string[]) => xs.map((x) => ({ value: x, label: x }));
  switch (key) {
    case "genre":
      return same(lib.genres);
    case "decade":
      return same(lib.decades.toReversed());
    case "lang":
      return lib.languages.map((l) => ({ value: l, label: language(l) ?? l }));
    case "rating":
    case "imdb":
      return IMDB_MIN.map((n) => ({ value: String(n), label: msg.imdb_min({ min: n }) }));
    case "cast":
      return same(lib.cast);
    case "director":
      return same(lib.directors);
    case "is":
      return (["unwatched", "progress", "watched", "downloading"] as const).map((v) => ({
        value: v,
        label: isToken(v)?.label ?? v,
      }));
    case "type":
      return ["movie", "series"].map((v) => ({ value: v, label: tabToken(v)?.label ?? v }));
    case "res":
      return RESOLUTIONS.map((r) => ({ value: r.label.toLowerCase(), label: r.label }));
    default:
      return [];
  }
};
// Keys a bare word is matched against for its qualified form.
const BARE = ["genre", "cast", "director", "lang", "decade"];
const MAX = 8;

export type Suggestion = { insert: string; label?: string; count?: number };
// What completes the word at `caret`: keys for a key prefix, the library's
// values (with how many titles each keeps) after `key:`, and the qualified form
// of a bare word that starts a value. `from`/`to` is the word they replace.
export const suggest = (q: string, caret: number, titles: Title[], lib: Facets, watch?: WatchState) => {
  const all = segments(q);
  const at = all.find((s) => s.from < caret && caret <= s.to);
  if (!at) return undefined;
  const others = all.filter((s) => s !== at).flatMap((s) => read(s.text, lib).token ?? []);
  // Through the shelf's own parser and predicate, as the filter row counts.
  const count = (t: Token) =>
    t.key === "tab"
      ? matching(titles, tabOf(t.value), NO_FILTERS, "", watch).length
      : matching(titles, "all", parseLibrary("/library", `${new URLSearchParams([[t.key, t.value]])}`).f, "", watch)
          .length;
  const offer = (key: string, negated: boolean, value: string, label: string): Suggestion[] => {
    const insert = `${negated ? "-" : ""}${key}:${/[\s"]/.test(value) ? `"${value.replaceAll('"', "")}"` : value}`;
    const token = read(insert, lib).token;
    if (!token || insert === at.text || others.some((o) => o.key === token.key && o.value === token.value)) return [];
    const n = count(token);
    return n > 0 ? [{ insert, label, count: n }] : [];
  };
  const starts = (label: string, value: string, typed: string) => {
    const t = typed.toLowerCase();
    return [value, ...label.split(/\s+/)].some((x) => x.toLowerCase().startsWith(t));
  };
  const m = QUALIFIER.exec(at.text);
  const key = m?.[2]?.toLowerCase();
  const items: Suggestion[] =
    m && key && KEYS.includes(key)
      ? values(key, lib)
          .filter((x) => starts(x.label, x.value, unquote(m[3] ?? "").v))
          .flatMap((x) => offer(key, m[1] === "-", x.value, x.label))
      : at.text.length >= 2 && !at.text.includes(":") && !at.text.includes('"')
        ? [
            ...KEYS.filter((k) => k.startsWith(at.text.toLowerCase())).map((k) => ({ insert: `${k}:` })),
            ...BARE.flatMap((k) =>
              values(k, lib)
                .filter((x) => starts(x.label, x.value, at.text))
                .flatMap((x) => offer(k, false, x.value, x.label)),
            ),
          ]
        : [];
  return items.length ? { from: at.from, to: at.to, items: items.slice(0, MAX) } : undefined;
};
