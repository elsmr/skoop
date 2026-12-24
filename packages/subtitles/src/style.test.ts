import { expect, test } from "bun:test";
import { rise } from "./paint";
import {
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  lookOf,
  lookStyle,
  stepped,
  SUBTITLE_BRIGHTNESS,
  SUBTITLE_SIZES,
  subtitleStyle,
} from "./style";

test("a look is known by colour, edge and background, whatever the size, height and brightness", () => {
  const style = { ...DEFAULT_SUBTITLES, size: 1.25, height: 3, opacity: 0.7 };
  expect(lookOf(style, false)).toBe("default");
  expect(lookOf({ ...style, ...lookStyle("boxed", false) }, false)).toBe("boxed");
  expect(lookOf({ ...style, color: "#123456" }, false)).toBeUndefined();
});

test("on HDR a look keeps the dimmer colour, and an SDR one is not mistaken for it", () => {
  expect(lookStyle("outline", true)).toEqual({ color: "#cfcfcf", edge: "outline", background: "none" });
  expect(lookOf(DEFAULT_SUBTITLES_HDR, true)).toBe("default");
  expect(lookOf(DEFAULT_SUBTITLES, true)).toBeUndefined();
});

test("a value steps along its list, from its neighbour when it is not in it, and stops at the ends", () => {
  expect(stepped(SUBTITLE_SIZES, 1.25, 1)).toBe(1.5);
  expect(stepped(SUBTITLE_SIZES, 1.3, 1)).toBe(1.5);
  expect(stepped(SUBTITLE_SIZES, 1.3, -1)).toBe(1.25);
  expect(stepped(SUBTITLE_SIZES, 2.5, 1)).toBe(2.5);
  expect(stepped(SUBTITLE_BRIGHTNESS, 0.55, -1)).toBe(0.5);
});

test("only a whole height from 0 to 6 survives storage", () => {
  expect(subtitleStyle({ height: 4 })).toEqual({ height: 4 });
  for (const height of [-1, 7, 1.5, "2"]) expect(subtitleStyle({ height })).toEqual({});
});

test("a bitmap line rises by the height or clear of the controls, whichever is higher, and never off the top", () => {
  const o = { canvas: 1000, picture: { top: 0, height: 1000 } };
  const line = { top: 880, bottom: 940 };
  expect(rise(line, { ...o, height: 0, floor: 0 })).toBe(0);
  expect(rise(line, { ...o, height: 2, floor: 0 })).toBe(100);
  expect(rise(line, { ...o, height: 0, floor: 104 })).toBe(44);
  expect(rise(line, { ...o, height: 2, floor: 104 })).toBe(100);
  expect(rise({ top: 500, bottom: 940 }, { ...o, height: 6, floor: 900 })).toBe(500);
  expect(rise({ top: 60, bottom: 120 }, { ...o, height: 6, floor: 104 })).toBe(0);
});
