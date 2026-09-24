import { expect, test } from "bun:test";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skipsPath } from "../../plan/skips";
import type { Skip, Target } from "@skoop/contract";
import { skipsEnricher } from "./skips";
import "../../test";

const ffmpeg = Bun.which("ffmpeg") ?? "";
const ffprobe = Bun.which("ffprobe") ?? "";
const item = { imdbId: "tt0000002" as const, kind: "series" as const, title: "Quiet Signal", ids: {} };
const intro: Skip = { kind: "intro", start: 60, end: 72, source: "fingerprint", confirmed: true };
const credits: Skip = { kind: "credits", start: 1200, source: "crowd", confirmed: true };

const episode = async (skips: Skip[]): Promise<Target> => {
  const dir = await mkdtemp(join(tmpdir(), "skips-"));
  const video = join(dir, "Quiet Signal S01E02.mkv");
  const gen = Bun.spawn([ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc=size=64x36:rate=1", "-t", "2", video]);
  expect(await gen.exited).toBe(0);
  const s = await stat(video);
  await Bun.write(skipsPath(video), JSON.stringify({ skips, size: s.size, mtimeMs: s.mtimeMs }));
  return { item, path: video, originalName: "x", releaseName: "x", season: 1, episode: 2 };
};

test.skipIf(!ffmpeg || !ffprobe)("a file a sibling taught only its intro is still looked at for credits", async () => {
  const e = skipsEnricher({ enabled: true, crowd: false }, ffmpeg, ffprobe);
  // Too short to look at: the answer of a file that got past "already detected".
  expect(await e.apply(await episode([intro]))).toBeOk({ status: "skipped", note: "too short to have an intro" });
  expect(await e.apply(await episode([intro, credits]))).toBeOk({ status: "skipped", note: "already detected" });
});
