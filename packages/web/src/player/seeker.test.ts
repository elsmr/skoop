import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { seeker } from "./seeker";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

const rig = () => {
  const did: string[] = [];
  const at = { t: 0 };
  const media = {
    readyState: 4,
    paused: false,
    get currentTime() {
      return at.t;
    },
    set currentTime(t: number) {
      at.t = t;
      did.push(`seek ${t}`);
    },
    play: () => {
      did.push("play");
      return Promise.resolve();
    },
    pause: () => void did.push("pause"),
  };
  const seen = { late: false };
  const s = seeker({ late: (l) => (seen.late = l), refused: () => did.push("refused") });
  s.attach(media);
  return { s, did, media, seen };
};

test("one seek at a time: what is asked meanwhile collapses into the last of it", () => {
  const { s, did } = rig();
  [10, 20, 30, 40].forEach(s.to);
  expect(did).toEqual(["seek 10"]);
  s.landed();
  expect(did).toEqual(["seek 10", "seek 40"]);
  s.landed();
  expect(did).toEqual(["seek 10", "seek 40"]);
  expect(s.busy()).toBe(false);
});

test("playback stays held until it settles, and until the last seek is the one under way", () => {
  const { s, did } = rig();
  s.hold(true);
  s.to(10);
  s.to(20);
  s.settle();
  expect(did).toEqual(["pause", "seek 10"]);
  s.landed();
  expect(did).toEqual(["pause", "seek 10", "seek 20", "play"]);
  expect(s.held()).toBe(false);
});

test("settling where the picture already is, or is on its way to, does not seek again", () => {
  const { s, did } = rig();
  s.hold(true);
  s.to(10);
  s.to(10);
  s.landed();
  s.to(10);
  s.settle();
  expect(did).toEqual(["pause", "seek 10", "play"]);
});

test("a skip from a paused picture leaves it paused, unless play was pressed on the way", () => {
  const a = rig();
  a.s.hold(false);
  a.s.to(10);
  a.s.settle();
  expect(a.did).not.toContain("play");
  const b = rig();
  b.s.hold(false);
  b.s.resume(true);
  b.s.to(10);
  b.s.settle();
  expect(b.did.at(-1)).toBe("play");
});

test("a slow frame is late, and a seek that never lands gives way to the next", () => {
  const { s, did, seen } = rig();
  s.to(10);
  jest.advanceTimersByTime(150);
  expect(seen.late).toBe(true);
  s.to(20);
  expect(did).toEqual(["seek 10"]);
  jest.advanceTimersByTime(3000);
  expect(did).toEqual(["seek 10", "seek 20"]);
});

test("the thumbnail stays up past a frame that is no longer wanted, until the wanted one lands", () => {
  const { s, seen } = rig();
  s.to(10);
  jest.advanceTimersByTime(150);
  s.to(20);
  s.landed();
  expect(seen.late).toBe(true);
  s.landed();
  expect(seen.late).toBe(false);
});

test("before the file has loaded, the last place asked for waits for it", () => {
  const { s, did, media } = rig();
  media.readyState = 0;
  s.to(10);
  s.to(20);
  expect(did).toEqual([]);
  media.readyState = 1;
  s.pump();
  expect(did).toEqual(["seek 20"]);
});
