import { expect, test } from "bun:test";
import { createUser, deleteUser } from "./auth";
import { openDb } from "./index";
import { judge, listWatch, nextUp, putProgress, setWatched, type Verdict } from "./watch";

const tt = "tt0000001" as const;

const cases: [number, number | undefined, Verdict][] = [
  [30, 7200, undefined],
  [200, 7200, undefined],
  [200, undefined, { position: 200 }],
  [600, 7200, { position: 600 }],
  [6500, 7200, { watched: true }],
  [1300, 1400, { watched: true }],
  [1200, 1400, { position: 1200 }],
];
test.each(cases)("judge(%p, %p)", (position, duration, want) => {
  expect(judge(position, duration)).toEqual(want);
});

const row = (key: string, o: { position?: number; watched?: boolean; ago?: number } = {}) => ({
  key,
  position: o.position ?? 0,
  watched: o.watched ?? false,
  updatedAt: Temporal.Now.instant().subtract({ seconds: o.ago ?? 0 }),
});
const owned = ["S01E01", "S01E02", "S01E03", "S02E01"];

test("nextUp: nothing watched offers nothing", () => {
  expect(nextUp(owned, [])).toBeUndefined();
});
test("nextUp: the first episode on disk not yet watched, across seasons", () => {
  expect(nextUp(owned, [row("S01E01", { watched: true })])).toBe("S01E02");
  expect(nextUp(owned, [row("S01E03", { watched: true }), row("S01E01", { watched: true })])).toBe("S01E02");
  expect(nextUp(owned, [row("S02E01", { watched: true })])).toBe("S01E01");
  expect(
    nextUp(
      owned,
      owned.map((k) => row(k, { watched: true })),
    ),
  ).toBeUndefined();
});
test("nextUp: marked unwatched without a watched episode offers nothing", () => {
  expect(nextUp(owned, [row("S01E01")])).toBeUndefined();
});
test("nextUp: a gap on disk is skipped", () => {
  expect(nextUp(["S01E01", "S01E03"], [row("S01E01", { watched: true })])).toBe("S01E03");
});
test("nextUp: the most recent partway episode wins", () => {
  expect(
    nextUp(owned, [
      row("S01E03", { watched: true }),
      row("S01E01", { position: 500, ago: 10 }),
      row("S01E02", { position: 900, ago: 100 }),
    ]),
  ).toBe("S01E01");
  expect(nextUp(owned, [row("S01E05", { position: 500 }), row("S01E01", { watched: true })])).toBe("S01E02");
});

test("watch rows: progress, marks, and the cascade", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "a", role: "viewer" })._unsafeUnwrap();
  expect(putProgress(db, u.id, tt, "S01E01", 30, 3000)._unsafeUnwrap()).toBeUndefined();
  expect(putProgress(db, u.id, tt, "S01E01", 600, 3000)._unsafeUnwrap()).toMatchObject({
    position: 600,
    watched: false,
  });
  expect(putProgress(db, u.id, tt, "S01E01", 2900, 3000)._unsafeUnwrap()).toMatchObject({ position: 0, watched: true });
  expect(putProgress(db, u.id, tt, "S01E01", 600, 3000)._unsafeUnwrap()).toMatchObject({
    position: 600,
    watched: false,
  });
  setWatched(db, u.id, tt, ["S01E01", "S01E02"], true)._unsafeUnwrap();
  expect(
    listWatch(db, u.id)
      ._unsafeUnwrap()
      .map((r) => [r.key, r.watched, r.position]),
  ).toEqual([
    ["S01E01", true, 0],
    ["S01E02", true, 0],
  ]);
  setWatched(db, u.id, tt, ["S01E01"], false)._unsafeUnwrap();
  expect(
    listWatch(db, u.id)
      ._unsafeUnwrap()
      .map((r) => r.key),
  ).toEqual(["S01E02"]);
  deleteUser(db, u.id)._unsafeUnwrap();
  expect(listWatch(db, u.id)._unsafeUnwrap()).toEqual([]);
});
