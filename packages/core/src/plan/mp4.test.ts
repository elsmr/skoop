import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { okAsync } from "@skoop/std/result";
import { cuePoints } from "./matroska";
import { mp4Points } from "./mp4";
import "../test";

const ffmpeg = Bun.which("ffmpeg") ?? "";
const ffprobe = Bun.which("ffprobe") ?? "";

test.skipIf(!ffmpeg || !ffprobe)(
  "mp4: the sample tables give every video keyframe where ffprobe finds it, the moov read from the head or the tail through any reader",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "mp4-"));
    for (const moov of ["tail", "head"]) {
      const path = join(dir, `clip-${moov}.mp4`);
      const args = [
        "-v error -f lavfi -i testsrc=size=32x18:rate=5 -f lavfi -i sine=r=48000 -t 20 -g 10 -bf 2",
        `-c:v libx264 -crf 40 -c:a aac -b:a 64k${moov === "head" ? " -movflags +faststart" : ""}`,
      ].flatMap((a) => a.split(" "));
      await Bun.$`${ffmpeg} ${args} ${path}`.quiet();
      const packets =
        await Bun.$`${ffprobe} -v error -select_streams v:0 -show_entries packet=pts_time,pos,flags -of csv=p=0 ${path}`.text();
      const keyframes = packets
        .trim()
        .split("\n")
        .map((l) => l.split(","))
        .filter(([, , flags]) => flags?.startsWith("K"))
        .map(([pts, pos]) => ({ time: Number(pts), position: Number(pos) }));

      const points = (await cuePoints(path))._unsafeUnwrap();
      expect(points.map((p) => p.time.toFixed(3))).toEqual(keyframes.map((k) => k.time.toFixed(3)));
      expect(points.map((p) => p.position)).toEqual(keyframes.map((k) => k.position));
      expect(points.length).toBe(10);

      const bytes = await Bun.file(path).bytes();
      const reader = {
        read: (pos: number, len: number) => okAsync(bytes.subarray(pos, pos + len)),
        close: () => Promise.resolve(),
      };
      expect(await cuePoints(reader)).toBeOk(points);
    }
  },
);

const u32 = (...ns: number[]) => {
  const b = Buffer.alloc(ns.length * 4);
  ns.forEach((n, i) => b.writeUInt32BE(n, i * 4));
  return b;
};
const u64 = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
const box = (type: string, ...body: Uint8Array[]) =>
  Buffer.concat([u32(8 + body.reduce((n, b) => n + b.length, 0)), Buffer.from(type), ...body]);
const box64 = (type: string, ...body: Uint8Array[]) =>
  Buffer.concat([u32(1), Buffer.from(type), u64(16 + body.reduce((n, b) => n + b.length, 0)), ...body]);
// Three 100-byte video samples a second apart in one chunk at `at`, the first and third keyframes.
const clip = (o: { count?: number; at?: number; wide?: boolean } = {}) => {
  const at = o.at ?? 5_000;
  const stbl = box(
    "stbl",
    box("stts", u32(0, 1, 3, 1_000)),
    box("stsz", u32(0, 100, o.count ?? 3)),
    box("stsc", u32(0, 1, 1, 3, 1)),
    o.wide ? box("co64", u32(0, 1), u64(at)) : box("stco", u32(0, 1, at)),
    box("stss", u32(0, 2, 1, 3)),
  );
  const mdia = box(
    "mdia",
    box("mdhd", u32(0, 0, 0, 1_000, 0)),
    box("hdlr", u32(0, 0), Buffer.from("vide")),
    box("minf", stbl),
  );
  const moov = (o.wide ? box64 : box)("moov", box("mvhd", u32(0, 0, 0, 1_000, 0)), box("trak", mdia));
  return Buffer.concat([box("ftyp", Buffer.from("isom"), u32(0)), ...(o.wide ? [box64("mdat", u32(0))] : []), moov]);
};
const pointsOf = (bytes: Uint8Array) => mp4Points((pos, len) => okAsync(bytes.subarray(pos, pos + len)), "clip");

test("mp4: hand-built sample tables give each keyframe's time and first byte", async () => {
  expect(await pointsOf(clip())).toBeOk([
    { time: 0, position: 5_000 },
    { time: 2, position: 5_200 },
  ]);
});

test("mp4: 64-bit box sizes and co64 chunk offsets past 4 GiB are read", async () => {
  expect(await pointsOf(clip({ wide: true, at: 2 ** 33 }))).toBeOk([
    { time: 0, position: 2 ** 33 },
    { time: 2, position: 2 ** 33 + 200 },
  ]);
});

test("mp4: a moov cut short is an error, not a guess", async () => {
  const whole = clip();
  expect(await pointsOf(whole.subarray(0, whole.length - 10))).toBeErr();
});

test("mp4: a sample count of ten million is refused, however few samples the tables describe", async () => {
  expect(await pointsOf(clip({ count: 10_000_000 }))).toBeErr();
});
