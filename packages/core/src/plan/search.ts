import { log } from "../log";
import type { Indexer, Release, Scored, SearchOutcome } from "@skoop/contract";
import type { Want } from "./wants";
import { instruments, seconds } from "../telemetry";
import { seasonKey, wantKey } from "./library";
import { norm } from "../vocabulary/match";
import { parseRelease } from "../vocabulary/parse";
import { type Profile, rank } from "../vocabulary/quality";
import { fromSafe, type RA } from "@skoop/std/result";

const queries = ({ item, season, episode }: Want): string[] => {
  const base = item.title;
  if (item.kind === "movie") return [item.year ? `${base} ${item.year}` : base];
  if (season !== undefined && episode !== undefined) return [`${base} ${wantKey({ season, episode })}`];
  if (season !== undefined) return [`${base} ${seasonKey(season)}`, `${base} season ${season}`];
  return [base];
};

// One torrent from two indexers is the first one's, with the seeder count of whichever has one.
const dedupe = (releases: Release[]): Release[] =>
  [...Map.groupBy(releases, (r) => r.infoHash?.toLowerCase() ?? `${r.indexer}:${r.title}`).values()].flatMap((same) =>
    same.slice(0, 1).map((r) => ({ ...r, seeders: same.find((x) => x.seeders !== undefined)?.seeders })),
  );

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
  // One episode would be recorded as the whole season.
  if (season !== undefined) return p.type === "season-pack" && p.season === season;
  return p.type === "season-pack" || p.type === "episode";
};

export type SearchInput = {
  indexers: Indexer[];
  want: Want;
  profile: Profile;
  minutes: number;
};

// What each indexer contributed, so "nothing found" can say why: no indexers,
// indexers down, or releases that were not this title.
export type Found = { scored: Scored[]; outcomes: SearchOutcome[] };

const outcome = (i: Indexer, want: Want): Promise<SearchOutcome & { list: Release[] }> => {
  const start = performance.now();
  const qs = queries(want);
  return Promise.all(qs.map((q) => i.search(q, want.item.kind))).then((rs) => {
    const failed = rs.find((r) => r.isErr());
    const list = rs.flatMap((r) => (r.isOk() ? r.value : []));
    if (failed?.isErr()) log.failure(failed.error);
    instruments.search().record(seconds(start), { indexer: i.name, outcome: failed ? "error" : "ok" });
    log.debug("search.indexer", {
      indexer: i.name,
      queries: qs,
      releases: list.length,
      ms: Math.round(performance.now() - start),
    });
    return { indexer: i.name, releases: list.length, list, error: failed?.isErr() ? failed.error.message : undefined };
  });
};

export const findReleases = ({ indexers, want, profile, minutes }: SearchInput): RA<Found> =>
  fromSafe(Promise.all(indexers.map((i) => outcome(i, want)))).map((outcomes) => {
    const all = dedupe(outcomes.flatMap((o) => o.list));
    const mine = all.filter((r) => matches(want, r));
    const kept = new Set(mine);
    const unmatched = all.filter((r) => !kept.has(r));
    // Most "found nothing" reports are a title that failed to match; name a few.
    if (unmatched.length)
      log.debug("search.unmatched", {
        want: want.item.title,
        dropped: unmatched.length,
        sample: unmatched.slice(0, 5).map((r) => r.title),
      });
    return {
      scored: rank({ releases: mine, profile, minutes, kind: want.item.kind === "movie" ? "movie" : "episode" }),
      outcomes: outcomes.map((o) => ({ indexer: o.indexer, releases: o.releases, error: o.error })),
    };
  });

// Before its metadata only the name says the container. Scene releases are
// Matroska and rarely say so; these names say otherwise.
const NOT_MATROSKA = /(^|[ ._\-[(])(mp4|m4v|avi|wmv)([ ._\-\])]|$)/i;

// Fewer seeders than this rarely bring a stream's first seconds soon enough.
const STREAM_MIN_SEEDERS = 5;

// What a stream starts first, of the acceptable releases: those seeded enough
// by the profile's score, Matroska first at an equal score (only it is indexed
// in flight, from its cues); with none seeded enough, the most seeded.
export const streamFirst = (scored: Scored[]): Scored[] => {
  const seeders = (s: Scored) => s.release.seeders ?? 0;
  const seeded = (s: Scored) => seeders(s) >= STREAM_MIN_SEEDERS;
  const matroska = (s: Scored) => !NOT_MATROSKA.test(s.release.title);
  return scored.toSorted(
    (a, b) =>
      Number(!b.rejected) - Number(!a.rejected) ||
      Number(seeded(b)) - Number(seeded(a)) ||
      (seeded(a) ? 0 : seeders(b) - seeders(a)) ||
      b.score - a.score ||
      Number(matroska(b)) - Number(matroska(a)) ||
      seeders(b) - seeders(a),
  );
};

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
