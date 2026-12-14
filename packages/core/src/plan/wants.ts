import type { Episode, MediaItem } from "@skoop/contract";
import { key, MOVIE, seasonKey } from "./library";
import { FALLBACK_RUNTIME } from "../vocabulary/quality";

// One thing to fetch: a film, a season, or a single episode of `item`.
export type Want = { item: MediaItem; season?: number; episode?: number };

export type WantPlan = { wants: Want[]; notes: string[] };

type Input = {
  item: MediaItem;
  episodes: Episode[];
  // Episode keys on disk (library.owned) and keys of active downloads: null = the
  // whole item, "S03" = a season pack, "S03E05" = one episode.
  have: Set<string>;
  active: (string | null)[];
  seasons?: number[];
  episode?: number;
  replace: boolean;
  // A season pack is only right when every episode in it is wanted; a
  // scope covering part of a season passes false.
  packs?: boolean;
  today: Temporal.PlainDate;
};

// Minutes of content a want covers, for bitrate scoring. Episode runtimes
// vary a lot within a season (60–73 min in one HotD season), so each
// episode's own figure beats the show's nominal one; the nominal one beats
// the fallback.
export const wantMinutes = (w: Want, episodes: Episode[]): number => {
  if (w.item.kind === "movie") return w.item.runtimeMin ?? FALLBACK_RUNTIME.movie;
  const nominal = w.item.runtimeMin ?? FALLBACK_RUNTIME.episode;
  const covered = episodes.filter(
    (e) => (w.season === undefined || e.season === w.season) && (w.episode === undefined || e.episode === w.episode),
  );
  return covered.length ? covered.reduce((sum, e) => sum + (e.runtimeMin ?? nominal), 0) : nominal;
};

const list = (eps: number[]) => eps.map((e) => `E${String(e).padStart(2, "0")}`).join(" ");

// Aired, on disk, in flight: the three facts that decide whether an episode
// is still wanted. Disk owns presence, downloads own in-flight, metadata owns
// aired; nothing here is cached across them.
export const planWants = ({
  item,
  episodes,
  have,
  active,
  seasons,
  episode,
  replace,
  today,
  packs = true,
}: Input): WantPlan => {
  const covered = (s: number, e?: number) =>
    active.some((k) => k === null || k === seasonKey(s) || (e !== undefined && k === key(s, e)));

  if (item.kind === "movie") {
    if (!replace && have.has(MOVIE)) return { wants: [], notes: ["already in library"] };
    if (!replace && active.length) return { wants: [], notes: ["already downloading"] };
    return { wants: [{ item }], notes: [] };
  }

  const [single, ...more] = seasons ?? [];
  if (episode !== undefined && single !== undefined && more.length === 0) {
    const s = single;
    const k = key(s, episode);
    if (!replace && have.has(k)) return { wants: [], notes: [`${k} already in library`] };
    if (!replace && covered(s, episode)) return { wants: [], notes: [`${k} already downloading`] };
    return { wants: [{ item, season: s, episode }], notes: [] };
  }

  const all = [...new Set(episodes.map((e) => e.season))].toSorted((a, b) => a - b);
  return (seasons ?? all).reduce<WantPlan>(
    (acc, s) => {
      const inSeason = episodes.filter((e) => e.season === s);
      const aired = inSeason
        .filter((e) => e.aired === undefined || Temporal.PlainDate.compare(e.aired, today) <= 0)
        .map((e) => e.episode);
      const unaired = inSeason.length - aired.length;
      const sk = seasonKey(s);
      if (replace) return { ...acc, wants: [...acc.wants, { item, season: s }] };
      if (inSeason.length === 0) return { ...acc, notes: [...acc.notes, `${sk}: unknown to metadata providers`] };
      if (aired.length === 0) return { ...acc, notes: [...acc.notes, `${sk}: nothing aired yet`] };
      const ownedHere = aired.filter((e) => have.has(key(s, e)));
      const missing = aired.filter((e) => !have.has(key(s, e)) && !covered(s, e));
      const tail = unaired ? `, ${unaired} not yet aired` : "";
      if (missing.length === 0)
        return { ...acc, notes: [...acc.notes, `${sk}: complete (${ownedHere.length}/${aired.length})${tail}`] };
      const pack = packs && ownedHere.length === 0 && unaired === 0 && !covered(s);
      return {
        wants: [
          ...acc.wants,
          ...(pack ? [{ item, season: s }] : missing.map((e) => ({ item, season: s, episode: e }))),
        ],
        notes: [
          ...acc.notes,
          pack
            ? `${sk}: none on disk, fetching the season (${aired.length} episodes)`
            : `${sk}: have ${ownedHere.length}/${aired.length}, fetching ${list(missing)}${tail}`,
        ],
      };
    },
    { wants: [], notes: [] },
  );
};

// A stream plays one episode: its season as a pack when the planner would
// fetch it so, else that episode alone. A request that replaces (a release
// picked by hand) is its own want.
export const streamWants = (input: Input): WantPlan => {
  const one = planWants(input);
  const [season] = input.seasons ?? [];
  if (input.replace || input.episode === undefined || season === undefined || one.wants.length === 0) return one;
  const whole = planWants({ ...input, seasons: [season], episode: undefined });
  return whole.wants.some((w) => w.episode === undefined) ? whole : one;
};
