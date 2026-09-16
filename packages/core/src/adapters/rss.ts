const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "\x27")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

// Element and attribute names come from a fixed set of literals, so building
// the pattern from them is safe. Backslashes are doubled: template literals
// swallow single ones.
const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"))?.[1];
  return m === undefined ? undefined : decode(m.trim());
};

const attr = (xml: string, element: string, attribute: string) => {
  const m = xml.match(new RegExp(`<${element}\\b[^>]*\\b${attribute}="([^"]*)"`, "i"))?.[1];
  return m === undefined ? undefined : decode(m);
};

// Torznab/Newznab: <torznab:attr name="seeders" value="12"/>
const torznabAttr = (xml: string, name: string) =>
  xml.match(new RegExp(`<(?:torznab|newznab):attr\\s+name="${name}"\\s+value="([^"]*)"`, "i"))?.[1];

export type RssItem = {
  title?: string;
  link?: string;
  enclosure?: string;
  size?: string;
  get(name: string): string | undefined;
  attr(name: string): string | undefined;
};

export const rssItems = (xml: string): RssItem[] =>
  [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(([, body = ""]) => ({
    title: tag(body, "title"),
    link: tag(body, "link"),
    enclosure: attr(body, "enclosure", "url"),
    size: tag(body, "size") ?? attr(body, "enclosure", "length"),
    get: (name) => tag(body, name),
    attr: (name) => torznabAttr(body, name),
  }));

const UNITS = new Map<string, number>(
  Object.entries({
    b: 1,
    kib: 1024,
    mib: 1024 ** 2,
    gib: 1024 ** 3,
    tib: 1024 ** 4,
    kb: 1e3,
    mb: 1e6,
    gb: 1e9,
    tb: 1e12,
  }),
);

export const parseSize = (s?: string) => {
  if (!s) return undefined;
  if (/^\d+$/.test(s)) return Number(s);
  const [, num, unit = ""] = s.match(/([\d.]+)\s*([kmgt]i?b|b)/i) ?? [];
  return num === undefined ? undefined : Math.round(Number(num) * (UNITS.get(unit.toLowerCase()) ?? 1));
};
