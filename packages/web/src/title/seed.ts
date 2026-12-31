import type { MediaItem } from "@skoop/contract";

// What the card or search hit already knew, so the header paints before the detail arrives.
export type Seed = {
  title: string;
  year?: number;
  kind: MediaItem["kind"];
  poster?: string;
  // Landscape art for the hero: the backdrop, else the card's thumb.
  art?: string;
  // Where Back goes when the page was reached from somewhere other than the library.
  back?: string;
};
export const seedOf = (t: Seed & { item?: { thumb?: string; backdrop?: string } }): Seed => ({
  title: t.title,
  year: t.year,
  kind: t.kind,
  poster: t.poster,
  art: t.item?.backdrop ?? t.item?.thumb ?? t.art,
});
// Travels in history.state, which anything on the page can write.
export const asSeed = (s: unknown): Seed | undefined => {
  if (typeof s !== "object" || s === null) return undefined;
  const o: Record<string, unknown> = { ...s };
  return typeof o.title === "string" && (o.kind === "movie" || o.kind === "series")
    ? {
        title: o.title,
        kind: o.kind,
        year: typeof o.year === "number" ? o.year : undefined,
        poster: typeof o.poster === "string" ? o.poster : undefined,
        art: typeof o.art === "string" ? o.art : undefined,
        back: typeof o.back === "string" && o.back.startsWith("/") ? o.back : undefined,
      }
    : undefined;
};

// The downloads tray opened over a title keeps its page underneath: the tray's history.state names it.
export const overTitle = (imdbId: string, seed?: Seed) => ({ ...seed, over: imdbId });
export const titleUnder = (s: unknown) =>
  typeof s === "object" && s !== null && "over" in s && typeof s.over === "string" ? s.over : undefined;
