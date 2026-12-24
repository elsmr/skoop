import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { okAsync } from "@skoop/std/result";
import { cuePoints } from "./matroska";
import "../test";

const ffmpeg = Bun.which("ffmpeg") ?? "";

test.skipIf(!ffmpeg)(
  "cuePoints: one cue per video keyframe with the Cluster holding it, from a file or any reader",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "mkv-"));
    const path = join(dir, "clip.mkv");
    const gen = Bun.spawn(
      [
        ffmpeg,
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=32x18:rate=5",
        "-f",
        "lavfi",
        "-i",
        "sine=r=48000",
        "-t",
        "20",
        "-g",
        "10",
        "-bf",
        "2",
        "-c:v",
        "libx264",
        "-crf",
        "40",
        "-c:a",
        "ac3",
        "-b:a",
        "64k",
        path,
      ],
      { stderr: "pipe" },
    );
    expect(await gen.exited).toBe(0);
    // Older ffmpeg (4.x) stamps every keyframe after the first 5 ms late.
    const points = (await cuePoints(path))._unsafeUnwrap();
    const cues = points.map((p) => Math.round(p.time));
    expect(cues).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);

    const bytes = await Bun.file(path).bytes();
    const positions = points.map((p) => p.position);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
    for (const at of positions) expect([...bytes.subarray(at, at + 4)]).toEqual([0x1f, 0x43, 0xb6, 0x75]);
    const closed = { n: 0 };
    const reader = {
      read: (pos: number, len: number) => okAsync(bytes.subarray(pos, pos + len)),
      close: () => {
        closed.n++;
        return Promise.resolve();
      },
    };
    expect(await cuePoints(reader)).toBeOk(points);
    expect(closed.n).toBe(1);
  },
);

test("cuePoints: not matroska is an error, not a guess", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mkv-"));
  const path = join(dir, "x.mkv");
  await writeFile(path, "not an mkv at all");
  const r = await cuePoints(path);
  expect(r.isErr() && r.error.message).toMatch(/not an EBML file/);
});
