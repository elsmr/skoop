import type { CardTitle } from "@skoop/contract";
import { decadeOf } from "@/library/filters";
import type { Title } from "@/library/model";
import { LIBRARY } from "@/routes";

// What a title shares with others in the library, named as the shelf's URL
// parameter that filters by it.
export type Kind = "decade" | "genre" | "imdb" | "cast" | "director" | "lang";
export type Connection = { kind: Kind; value: string };

// The shelf's minimum rating that still holds this one: 8.2 links to 8+.
export const bandOf = (imdb: number | undefined) =>
  imdb === undefined ? undefined : imdb >= 8 ? 8 : imdb >= 7.5 ? 7.5 : imdb >= 7 ? 7 : undefined;

const holds: Record<Kind, (t: Title, v: string) => boolean> = {
  decade: (t, v) => t.year !== undefined && decadeOf(t.year) === v,
  genre: (t, v) => t.item?.genres?.includes(v) ?? false,
  imdb: (t, v) => (t.item?.ratings?.imdb ?? -1) >= Number(v),
  cast: (t, v) => t.item?.cast?.includes(v) ?? false,
  director: (t, v) => t.item?.directors?.includes(v) ?? false,
  lang: (t, v) => t.item?.language === v,
};

export const sharing = (titles: Title[], imdbId: string, c: Connection) =>
  titles.filter((t) => t.imdbId !== imdbId && holds[c.kind](t, c.value));

export const connectionPath = (c: Connection) => `${LIBRARY}?${new URLSearchParams({ [c.kind]: c.value })}`;

type Self = { imdbId: string } & Pick<CardTitle, "cast" | "directors" | "genres">;

// The one row worth showing for a person: a director who made others here,
// else whoever of the cast is in the most of them.
export const strongest = (titles: Title[], self: Self) => {
  const best = (kind: "director" | "cast", names: string[]) =>
    names
      .map((value) => ({ link: { kind, value }, titles: sharing(titles, self.imdbId, { kind, value }) }))
      .filter((r) => r.titles.length > 0)
      .toSorted((a, b) => b.titles.length - a.titles.length)[0];
  return best("director", self.directors ?? []) ?? best("cast", self.cast ?? []);
};

// Up to six titles sharing the most genres, the better rated first.
export const alike = (titles: Title[], self: Self, shown: Set<string>) => {
  const genres = self.genres ?? [];
  const overlap = (t: Title) => (t.item?.genres ?? []).filter((g) => genres.includes(g)).length;
  const imdb = (t: Title) => t.item?.ratings?.imdb ?? 0;
  return titles
    .filter((t) => t.imdbId !== self.imdbId && !shown.has(t.imdbId) && overlap(t) > 0)
    .toSorted((a, b) => overlap(b) - overlap(a) || imdb(b) - imdb(a))
    .slice(0, 6);
};
