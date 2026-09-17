import { describe, expect, test } from "bun:test";
import { parseSup } from "./pgs";

const seg = (pts: number, type: number, body: number[]) => [
  0x50,
  0x47,
  ...u32(pts * 90000),
  0,
  0,
  0,
  0,
  type,
  body.length >> 8,
  body.length & 0xff,
  ...body,
];
const u16 = (n: number) => [n >> 8, n & 0xff];
const u32 = (n: number) => [...u16(Math.floor(n / 65536)), ...u16(n % 65536)];

// 1920×1080 plane, one object at (700, 950) using palette 0.
const pcs = (pts: number, objects: number) =>
  seg(
    pts,
    0x16,
    [...u16(1920), ...u16(1080), 0x10, ...u16(1), 0x80, 0, 0, objects, ...u16(0), 0, 0, ...u16(700), ...u16(950)].slice(
      0,
      objects ? undefined : 11,
    ),
  );
// Entry 1: white, opaque. Entry 2: half-transparent.
const pds = (pts: number) => seg(pts, 0x14, [0, 0, 1, 235, 128, 128, 255, 2, 235, 128, 128, 128]);
// 4×2: row 0 = colour 1 ×4 as a coloured short run; row 1 = one pixel colour 2, 3 transparent by short run.
const rle = [0x00, 0x84, 0x01, 0x00, 0x00, 0x02, 0x00, 0x03, 0x00, 0x00];
const ods = (pts: number) => seg(pts, 0x15, [...u16(0), 0, 0xc0, 0, 0, rle.length + 4, ...u16(4), ...u16(2), ...rle]);
const end = (pts: number) => seg(pts, 0x80, []);

describe("parseSup", () => {
  test("a display set with objects is a cue ended by the next composition", () => {
    const cues = parseSup(
      new Uint8Array([...pcs(10, 1), ...pds(10), ...ods(10), ...end(10), ...pcs(12.5, 0), ...end(12.5)]),
    );
    expect(cues).toHaveLength(1);
    const [c] = cues;
    expect(c?.start).toBe(10);
    expect(c?.end).toBe(12.5);
    expect(c?.bitmap.screen).toEqual({ w: 1920, h: 1080 });
    const f = c?.bitmap.frames[0];
    expect(f && { x: f.x, y: f.y, w: f.w, h: f.h }).toEqual({ x: 700, y: 950, w: 4, h: 2 });
    // Row 0 opaque white, row 1 one half-transparent pixel then clear.
    expect([...(f?.rgba.subarray(0, 4) ?? [])]).toEqual([255, 255, 255, 255]);
    expect([...(f?.rgba.subarray(12, 16) ?? [])]).toEqual([255, 255, 255, 255]);
    expect([...(f?.rgba.subarray(16, 20) ?? [])]).toEqual([255, 255, 255, 128]);
    expect([...(f?.rgba.subarray(20, 32) ?? [])]).toEqual(Array(12).fill(0));
  });

  test("a cue still showing when the window ends gets a bounded end", () => {
    const [c] = parseSup(new Uint8Array([...pcs(10, 1), ...pds(10), ...ods(10), ...end(10)]));
    expect(c?.end).toBe(18);
  });

  test("a clear on its own is not a cue", () => {
    expect(parseSup(new Uint8Array([...pcs(1, 0), ...end(1)]))).toEqual([]);
  });
});
