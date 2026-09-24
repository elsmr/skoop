import type { MediaItem } from "@skoop/contract";

// What the card or search hit already knew, so the header paints before the detail arrives.
export type Seed = {
  title: string;
  year?: number;
  kind: MediaItem["kind"];
  poster?: string;
  // Where Back goes when the page was reached from somewhere other than the library.
  back?: string;
};
export const seedOf = (t: Seed): Seed => ({
  title: t.title,
  year: t.year,
  kind: t.kind,
  poster: t.poster,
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
        back: typeof o.back === "string" && o.back.startsWith("/") ? o.back : undefined,
      }
    : undefined;
};
