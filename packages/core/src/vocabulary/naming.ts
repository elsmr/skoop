import { join } from "node:path";
import pupa from "pupa";
import type { MediaItem } from "@skoop/contract";

export const PRESETS = {
  jellyfin: {
    movie: "{title | clean} ({year}) [imdbid-{imdb}]/{title | clean} ({year}).{ext}",
    episode: "{series | clean} ({year}) [imdbid-{imdb}]/Season {s00}/{series | clean} {s00e00}.{ext}",
  },
  plex: {
    movie: "{title | clean} ({year}) {imdb-{imdb}}/{title | clean} ({year}).{ext}",
    episode: "{series | clean} ({year}) {imdb-{imdb}}/Season {s00}/{series | clean} - {s00e00}.{ext}",
  },
} as const;

// Only characters that are illegal or hostile in filenames go; everything else
// is the title as the metadata source spelled it.
const clean = (v: unknown) =>
  String(v)
    .replace(/[:/\\]/g, " -")
    .replace(/[<>"|?*\x00-\x1f]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/[. ]+$/, "")
    .trim();

const filters = {
  clean,
  upper: (v: unknown) => String(v).toUpperCase(),
  lower: (v: unknown) => String(v).toLowerCase(),
  title: (v: unknown) =>
    String(v)
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase()),
  kebab: (v: unknown) =>
    clean(v)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, ""),
  pad2: (v: unknown) => String(v).padStart(2, "0"),
};

const pad = (n: number) => String(n).padStart(2, "0");

export type MovieFields = { item: MediaItem; ext: string; tags?: string };
export type EpisodeFields = MovieFields & { season: number; episodes: number[]; episodeTitle?: string };

const episodeCode = (season: number, episodes: number[]) =>
  `S${pad(season)}${episodes.map((e) => `E${pad(e)}`).join("-")}`;

const movieData = ({ item, ext }: MovieFields) => ({
  title: item.title,
  year: item.year ?? "",
  imdb: item.imdbId,
  tmdb: item.ids.tmdb ?? "",
  tvdb: item.ids.tvdb ?? "",
  ext: ext.replace(/^\./, ""),
});

const episodeData = (f: EpisodeFields) => ({
  ...movieData(f),
  series: f.item.title,
  season: f.season,
  s00: pad(f.season),
  s00e00: episodeCode(f.season, f.episodes),
  episode: f.episodes[0] ?? "",
  e00: f.episodes.map(pad).join("-"),
  episodeTitle: f.episodeTitle ?? "",
});

const render = (template: string, data: Record<string, unknown>) =>
  pupa(template, data, { filters, ignoreMissing: false })
    .split("/")
    .map((segment) => clean(segment))
    .filter(Boolean);

export type Templates = { movie: string; episode: string };

export const movieRelPath = (t: Templates, f: MovieFields) => join(...render(t.movie, movieData(f)));
export const episodeRelPath = (t: Templates, f: EpisodeFields) => join(...render(t.episode, episodeData(f)));

export const templatesFrom = (naming: {
  preset: keyof typeof PRESETS;
  movie?: string;
  episode?: string;
}): Templates => ({
  movie: naming.movie ?? PRESETS[naming.preset].movie,
  episode: naming.episode ?? PRESETS[naming.preset].episode,
});

export const validateTemplate = (template: string, kind: "movie" | "episode") => {
  const sample: MediaItem = {
    imdbId: "tt0000001",
    kind: kind === "movie" ? "movie" : "series",
    title: "Sample",
    year: 2000,
    ids: {},
  };
  const t: Templates = { movie: template, episode: template };
  return kind === "movie"
    ? movieRelPath(t, { item: sample, ext: "mkv" })
    : episodeRelPath(t, { item: sample, ext: "mkv", season: 1, episodes: [1] });
};
