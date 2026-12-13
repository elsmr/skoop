import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { okAsync } from "@skoop/std/result";
import { cuePoints } from "./matroska";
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
