import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cueTimes } from "./matroska";
import "../test";

const ffmpeg = Bun.which("ffmpeg") ?? "";

test.skipIf(!ffmpeg)("cueTimes: one cue per video keyframe, from the file's own index", async () => {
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
  const cues = (await cueTimes(path))._unsafeUnwrap().map((t) => Math.round(t));
  expect(cues).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
});

test("cueTimes: not matroska is an error, not a guess", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mkv-"));
  const path = join(dir, "x.mkv");
  await writeFile(path, "not an mkv at all");
  const r = await cueTimes(path);
  expect(r.isErr() && r.error.message).toMatch(/not an EBML file/);
});
