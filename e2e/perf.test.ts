import { afterAll, expect, test } from "bun:test";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fakes, home, MOVIE, removeTempDirs, skoop } from "./harness";

// Budgets for the enrich passes. Shared runners are slow and noisy, so the
// trickplay budget is not a number but a reference run on the same machine:
// ffmpeg decoding every frame of the clip. Keyframe-only decode is what
// keeps skoop's whole pass (binary start-up included) under that; lose it
// and the pass is a multiple, not a few percent.
const fake = fakes();
const h = await home(fake.url);
const env = { ...h.env, SKOOP_ENRICH__TRICKPLAY__ENABLED: "true", SKOOP_HWACCEL__MODE: "off" };
const dir = join(h.movies, `${MOVIE.name} (${MOVIE.year}) [imdbid-${MOVIE.imdb_id}]`);
const video = join(dir, `${MOVIE.name} (${MOVIE.year}).mkv`);
await mkdir(dir, { recursive: true });
await Bun.$`ffmpeg -v error -y -f lavfi -i testsrc2=size=1280x720:rate=25 -t 90 -g 50 -c:v libx264 -preset ultrafast -pix_fmt yuv420p ${video}`.quiet();
afterAll(async () => {
  await fake.stop();
  removeTempDirs();
});

const timed = async (f: () => Promise<unknown>) => {
  const t0 = performance.now();
  await f();
  return performance.now() - t0;
};
const enrich = (only: string) => async () => {
  const r = await skoop({ ...h, env }, "library", "enrich", h.movies, "--only", only);
  expect(r.stderr).toBe("");
  expect(r.code).toBe(0);
};

test("trickplay: the whole pass beats a plain every-frame decode of the clip", async () => {
  const reference = await timed(() =>
    Bun.$`ffmpeg -v error -i ${video} -vf fps=1/15,scale=240:-2,tile=10x10 -q:v 6 -an -f null -`.quiet(),
  );
  const pass = await timed(enrich("trickplay"));
  expect(await readdir(join(dir, ".skoop"))).toContain(`${MOVIE.name} (${MOVIE.year}).trickplay-0.jpg`);
  expect(pass).toBeLessThan(reference);
});

test("keyframes: indexed from the Cues in well under a full read's time", async () => {
  const pass = await timed(enrich("keyframes"));
  expect(await readdir(join(dir, ".skoop"))).toContain(`${MOVIE.name} (${MOVIE.year}).keyframes.json`);
  expect(pass).toBeLessThan(5_000);
});
