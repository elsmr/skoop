// Kept free of valibot so a browser bundle can use it without pulling in the schemas.
export type ImdbId = `tt${string}`;
export const isImdbId = (s: string): s is ImdbId => /^tt\d+$/.test(s);
// The most rows one page of a list operation holds (api.ts pageQuery).
export const PAGE_MAX = 500;
