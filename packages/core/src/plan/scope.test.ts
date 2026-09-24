import { expect, test } from "bun:test";
import "../test";
import type { Episode, MediaItem } from "@skoop/contract";
import { nextCheck, parseScope, planFollow, releasableAt, satisfied, scopeText } from "./scope";

const show: MediaItem = { imdbId: "tt0000002", kind: "series", title: "Quiet Signal", ids: {} };
const day = Temporal.PlainDate.from;
const days = (n: number) => Temporal.Duration.from({ days: n });
const hours = (n: number) => Temporal.Duration.from({ hours: n });
const ep = (season: number, episode: number, aired?: string): Episode => ({
  season,
  episode,
  aired: aired === undefined ? undefined : day(aired),
});
const eps = [ep(1, 1, "2025-01-01"), ep(1, 2, "2025-01-08"), ep(2, 1, "2026-09-10"), ep(2, 2, "2026-09-17"), ep(2, 3)];
const today = day("2026-09-14");
const now = Temporal.Instant.from("2026-09-14T12:00:00Z");

test("scope round-trips", () => {
  for (const s of ["*", "new", "all", "from:S03", "S03", "S03E05"]) expect(parseScope(s).map(scopeText)).toBeOk(s);
  expect(parseScope("season 3").isErr()).toBe(true);
});

test("new: only what airs after the follow date, no season packs for a partial season", () => {
  const plan = planFollow({
    scope: { kind: "new" },
    follow: { since: day("2026-09-01") },
    item: show,
    episodes: eps,
    have: new Set(),
    active: [],
    today,
  });
  expect(plan.wants.map((w) => [w.season, w.episode])).toEqual([[2, 1]]);
  expect(plan.covered.map((e) => e.episode)).toEqual([1, 2]);
});

test("from S02 covers whole seasons and may take a pack", () => {
  const plan = planFollow({
    scope: { kind: "from", season: 2 },
    follow: { since: null },
    item: show,
    episodes: eps.filter((e) => e.aired !== undefined && Temporal.PlainDate.compare(e.aired, today) <= 0),
    have: new Set(),
    active: [],
    today,
  });
  expect(plan.wants.map((w) => [w.season, w.episode])).toEqual([[2, undefined]]);
});

test("satisfied: a season when on disk; open-ended only once the show has ended", () => {
  const have = new Set(["S01E01", "S01E02"]);
  const s1 = planFollow({
    scope: { kind: "season", season: 1 },
    follow: { since: null },
    item: show,
    episodes: eps,
    have,
    active: [],
    today,
  });
  expect(satisfied({ kind: "season", season: 1 }, show, s1)).toBe(true);
  const all = planFollow({
    scope: { kind: "all" },
    follow: { since: null },
    item: show,
    episodes: eps.slice(0, 2),
    have,
    active: [],
    today,
  });
  expect(satisfied({ kind: "all" }, show, all)).toBe(false);
  expect(satisfied({ kind: "all" }, { ...show, status: "ended" }, all)).toBe(true);
});

test("releasable: digital date wins, else theatrical plus the wait, else unknown", () => {
  const m = (released: MediaItem["released"]): MediaItem => ({
    imdbId: "tt1",
    kind: "movie",
    title: "M",
    ids: {},
    released,
  });
  const iso = (d: Temporal.PlainDate | undefined) => d?.toString();
  expect(iso(releasableAt(m({ theatrical: day("2026-08-01"), digital: day("2026-09-20") }), days(60)))).toBe(
    "2026-09-20",
  );
  expect(iso(releasableAt(m({ theatrical: day("2026-08-01") }), days(60)))).toBe("2026-09-30");
  expect(releasableAt(m(undefined), days(60))).toBeUndefined();
  expect(releasableAt(show, days(60))).toBeUndefined();
});

test("cadence: hourly when fresh, check_hours otherwise, wake for the next air date when idle", () => {
  const wait = (i: Temporal.Instant) => Math.round(i.since(now).total("hours"));
  const check = hours(6);
  const fresh = nextCheck(
    { wants: [{ item: show, season: 2, episode: 1 }], covered: eps, releasableAt: null, check },
    now,
  );
  expect(wait(fresh)).toBe(1);
  const old = nextCheck(
    { wants: [{ item: show, season: 1, episode: 1 }], covered: eps, releasableAt: null, check },
    now,
  );
  expect(wait(old)).toBe(6);
  const idle = nextCheck({ wants: [], covered: [ep(2, 2, "2026-09-15")], releasableAt: null, check }, now);
  expect(idle.toString()).toBe("2026-09-15T00:00:00Z");
  const far = nextCheck({ wants: [], covered: eps, releasableAt: null, check }, now);
  expect(wait(far)).toBe(24);
  const nothing = nextCheck({ wants: [], covered: [], releasableAt: null, check }, now);
  expect(wait(nothing)).toBe(24);
});
