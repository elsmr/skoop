import unhomoglyph from "unhomoglyph";
import type { MediaItem } from "@skoop/contract";

// Strict normalization: case, diacritics, punctuation, "&". Anything equal
// after this is the same title for our purposes.
export const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const ARTICLES = new Set(["the", "a", "an", "le", "la", "les", "el", "los", "las", "der", "die", "das", "il", "lo"]);

export const dropArticle = (s: string) => {
  const [first, ...rest] = s.split(" ");
  return first && ARTICLES.has(first) && rest.length ? rest.join(" ") : s;
};

// Stylized digits inside a word: "plur1bus" → "pluribus". Ambiguous digits
// expand to every reading ("se7en" → seten, seven) and any of them may match.
// Pure numbers ("1917") are left alone.
const LEET = new Map([
  ["0", ["o"]],
  ["1", ["i", "l"]],
  ["3", ["e"]],
  ["4", ["a"]],
  ["5", ["s"]],
  ["7", ["t", "v"]],
  ["8", ["b"]],
]);
const MAX_VARIANTS = 64;

const expandWord = (word: string): string[] =>
  /\p{L}/u.test(word)
    ? [...word].reduce<string[]>(
        (acc, ch) => acc.flatMap((prefix) => (LEET.get(ch) ?? [ch]).map((r) => prefix + r)).slice(0, MAX_VARIANTS),
        [""],
      )
    : [word];

// Loose forms: Unicode confusable skeleton + every leet reading. Only ever
// compared against another loose form, never shown; "m" becomes "rn" in
// skeletons.
export const looseVariants = (s: string): Set<string> => {
  const words = norm(s).split(" ").map(expandWord);
  const combos = words.reduce<string[]>(
    (acc, ws) => acc.flatMap((prefix) => ws.map((w) => (prefix ? `${prefix} ${w}` : w))).slice(0, MAX_VARIANTS),
    [""],
  );
  return new Set(combos.map(unhomoglyph));
};

export const loose = (s: string) => looseVariants(s).values().next().value ?? "";

const looseEqual = (A: Set<string>, b: string) => {
  const B = looseVariants(b);
  return [...A].some((v) => B.has(v));
};

const bigrams = (s: string) => {
  const t = s.replace(/ /g, "");
  return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2));
};

export const dice = (a: string, b: string) => {
  const A = bigrams(a);
  const Bs = bigrams(b);
  const B = new Map<string, number>();
  for (const g of Bs) B.set(g, (B.get(g) ?? 0) + 1);
  const hits = A.reduce((n, g) => {
    const left = B.get(g) ?? 0;
    if (left > 0) B.set(g, left - 1);
    return left > 0 ? n + 1 : n;
  }, 0);
  return A.length + Bs.length === 0 ? 1 : (2 * hits) / (A.length + Bs.length);
};

// Two-row edit distance; each cell reads the one above (prev), above-left
// (prev[j-1]) and to its left (the row so far).
export const levenshtein = (a: string, b: string) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++) {
      const above = prev[j + 1] ?? 0;
      const diag = prev[j] ?? 0;
      const left = row[j] ?? 0;
      row.push(Math.min(above + 1, left + 1, diag + (a[i] === b[j] ? 0 : 1)));
    }
    prev = row;
  }
  return prev[b.length] ?? 0;
};

export const similarity = (a: string, b: string) => {
  const lev = 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);
  return Math.max(dice(a, b), lev);
};

export type Match = { item: MediaItem; score: number; reasons: string[] };

// The query side is fixed across candidates; normalize it once per ranking.
type Query = { q: string; article: string; variants: Set<string> };
const queryOf = (raw: string): Query => {
  const q = norm(raw);
  return { q, article: dropArticle(q), variants: looseVariants(q) };
};

const titleScore = ({ q, article, variants }: Query, t: string): [number, string] | undefined => {
  if (q === t) return [100, "exact"];
  if (article === dropArticle(t)) return [90, "article"];
  // "mythic quest ravens banquet" is Mythic Quest with a season subtitle; a
  // one-word title as prefix is too weak to trust on its own.
  if (q.startsWith(`${t} `)) return t.includes(" ") ? [75, "show prefix"] : [55, "one-word prefix"];
  if (looseEqual(variants, t)) return [70, "confusables/leet"];
  const sim = similarity(q, t);
  // Ranking only: 50 + year + top hit stays under ACCEPT, so a one-letter
  // difference ("Nights"/"Lights") never auto-matches.
  if (sim >= 0.85) return [50, `similar ${sim.toFixed(2)}`];
  return undefined;
};

const yearScore = (want: number | undefined, have: number | undefined): [number, string] => {
  if (want === undefined || have === undefined) return [0, ""];
  const d = Math.abs(want - have);
  return d === 0 ? [15, "year"] : d === 1 ? [5, "year±1"] : [-30, `year off by ${d}`];
};

const scoreMatch = (query: Query, year: number | undefined, item: MediaItem, rank: number): Match | undefined => {
  const t = titleScore(query, norm(item.title));
  if (!t) return undefined;
  const y = yearScore(year, item.year);
  const top: [number, string] = rank === 0 ? [5, "top hit"] : [0, ""];
  const parts = [t, y, top].filter(([, r]) => r);
  return {
    item,
    score: parts.reduce((n, [v]) => n + v, 0),
    reasons: parts.map(([v, r]) => `${r} ${v > 0 ? "+" : ""}${v}`),
  };
};

export const rankMatches = (query: string, year: number | undefined, items: MediaItem[]): Match[] => {
  const q = queryOf(query);
  return items
    .map((item, i) => scoreMatch(q, year, item, i))
    .filter((m): m is Match => m !== undefined)
    .toSorted((a, b) => b.score - a.score);
};

export const ACCEPT = 80;
export const MARGIN = 15;

// Auto-accept only a clear winner: strong on its own and well ahead of the
// runner-up, so near-duplicates (sequels, remakes) always go to a human.
export const pickConfident = ([best, second]: Match[]): MediaItem | undefined =>
  best && best.score >= ACCEPT && best.score - (second?.score ?? -Infinity) >= MARGIN ? best.item : undefined;

export const confident = (query: string, year: number | undefined, items: MediaItem[]): MediaItem | undefined =>
  pickConfident(rankMatches(query, year, items));

// What --yes may take: anything that at least resembles the query.
export const plausible = (query: string, items: MediaItem[]): MediaItem | undefined =>
  rankMatches(query, undefined, items)[0]?.item;
