import { type Failure, type RA, settle } from "../result";
import type { Indexer, Release, Want } from "../types";
import { norm } from "../vocabulary/match";
import { parseRelease } from "../vocabulary/parse";
import { type Profile, rank, type Scored } from "../vocabulary/quality";

const queries = ({ item, season, episode }: Want): string[] => {
  const base = item.title;
  if (item.kind === "movie") return [item.year ? `${base} ${item.year}` : base];
  if (season !== undefined && episode !== undefined)
    return [`${base} S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`];
  if (season !== undefined) return [`${base} S${String(season).padStart(2, "0")}`, `${base} season ${season}`];
  return [base];
};

const dedupe = (releases: Release[]) => {
  const seen = new Set<string>();
  return releases.filter((r) => {
    const key = r.infoHash?.toLowerCase() ?? `${r.indexer}:${r.title}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
};

// A release must be for exactly this title (sequels share prefixes), for this year on
// movies, and for the requested season/episode on shows.
export const matches = (want: Want, release: Release): boolean => {
  const p = parseRelease(release.title);
  const { item, season, episode } = want;
  if (norm(p.title) !== norm(item.title)) return false;
  if (item.kind === "movie")
    return (
      p.type !== "episode" &&
      p.type !== "season-pack" &&
      (p.year === undefined || item.year === undefined || Math.abs(p.year - item.year) <= 1)
    );
  if (episode !== undefined) return p.type === "episode" && p.season === season && p.episodes.includes(episode);
  if (season !== undefined)
    return (p.type === "season-pack" && p.season === season) || (p.type === "episode" && p.season === season);
  return p.type === "season-pack" || p.type === "episode";
};

export type SearchInput = {
  indexers: Indexer[];
  want: Want;
  profile: Profile;
  minutes: number;
  onFail?: (f: Failure) => void;
};

export const findReleases = ({ indexers, want, profile, minutes, onFail }: SearchInput): RA<Scored[]> =>
  settle(
    queries(want).flatMap((q) => indexers.map((i) => i.search(q, want.item.kind))),
    onFail,
  ).map((lists) =>
    rank({
      releases: dedupe(lists.flat()).filter((r) => matches(want, r)),
      profile,
      minutes,
      kind: want.item.kind === "movie" ? "movie" : "episode",
    }),
  );

// "quiet signal s03e07", "… s03", "… season 3", "harbor lights 2049":
// the episode tag and year come out of the query itself; flags override.
// A "year" past next year is part of the title ("Harbor Lights 2049").
export const splitQuery = (query: string) => {
  const plausibleYear = (y: number | undefined) =>
    y !== undefined && y <= Temporal.Now.plainDateISO().year + 1 ? y : undefined;
  const p = parseRelease(query);
  if ((p.type === "episode" || p.type === "season-pack") && p.season !== undefined)
    return { title: p.title, year: plausibleYear(p.year), season: p.season, episode: p.episodes[0] };
  const year = plausibleYear(Number(query.match(/\b((?:19|20)\d{2})\b$/)?.[1]) || undefined);
  return { title: year ? query.slice(0, -String(year).length).trim() : query, year };
};
