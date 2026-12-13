import { expect, test } from "bun:test";
import * as v from "valibot";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyframesPath } from "../../plan/keyframes";
import { Keyframes, type Probe, type Target } from "@skoop/contract";
import { ffprobe } from "../probe";
import { keyframesEnricher } from "./keyframes";
import { okAsync } from "@skoop/std/result";
import "../../test";

const ffmpeg = Bun.which("ffmpeg") ?? "";
const item = { imdbId: "tt0000001" as const, kind: "movie" as const, title: "Clip", ids: {} };

test.skipIf(!ffmpeg || !ffprobe().available)("enricher: one keyframe per GOP, second run skips", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kf-"));
  const video = join(dir, "Clip (2020).mkv");
  // 10 s at 5 fps, a keyframe every 2 s, two B-frames of reorder delay.
  const gen = Bun.spawn(
    [
      ffmpeg,
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=64x36:rate=5",
      "-t",
      "10",
      "-g",
      "10",
      "-bf",
      "2",
      video,
    ],
    { stderr: "pipe" },
  );
  expect(await gen.exited).toBe(0);

  const t: Target = { item, path: video, originalName: "x", releaseName: "x" };
  const e = keyframesEnricher(ffprobe());
  expect(await e.apply(t)).toBeOk({ status: "done", note: "5 keyframes" });
  const index = v.parse(Keyframes, await Bun.file(keyframesPath(video)).json());
  expect(index.times).toEqual([0, 2, 4, 6, 8]);
  expect(index.offset).toBeCloseTo(0.401);
  expect((await e.apply(t))._unsafeUnwrap().status).toBe("skipped");
});

test.skipIf(!ffmpeg || !ffprobe().available)("enricher: a file with no index is demuxed, with progress", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kf-"));
  const video = join(dir, "Clip (2020).ts");
  const gen = Bun.spawn(
    [
      ffmpeg,
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=64x36:rate=5",
      "-t",
      "10",
      "-g",
      "10",
      "-bf",
      "2",
      "-c:v",
      "libx264",
      video,
    ],
    { stderr: "pipe" },
  );
  expect(await gen.exited).toBe(0);
  const seen: number[] = [];
  const t: Target = { item, path: video, originalName: "x", releaseName: "x" };
  expect(await keyframesEnricher(ffprobe()).apply(t, (r) => seen.push(r))).toBeOk({
    status: "done",
    note: "5 keyframes",
  });
  expect(seen.length).toBeGreaterThan(5);
  expect(seen).toEqual(seen.toSorted((a, b) => a - b));
  expect(seen.at(-1)).toBeGreaterThan(0.9);
});

test("enricher: no ffprobe or ffmpeg is a skip, not a retry", async () => {
  const none: Probe & { available: boolean } = {
    available: false,
    streams: () => okAsync(undefined),
    subtitleTracks: () => okAsync(undefined),
    keyframes: () => okAsync(undefined),
    keyframesFromCues: () => okAsync(undefined),
  };
  const t: Target = { item, path: import.meta.path, originalName: "x", releaseName: "x" };
  expect(await keyframesEnricher(none).apply(t)).toBeOk({ status: "skipped", note: "ffprobe or ffmpeg not found" });
});
