import { expect, test } from "bun:test";
import { mkdtemp, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trickplayPaths } from "../../plan/trickplay";
import type { Target } from "@skoop/contract";
import { trickplayEnricher } from "./trickplay";
import { hwaccel } from "../hwaccel";
import { ffprobe } from "../probe";
import "../../test";

const cfg = { interval: 15, width: 240, tile: 10, quality: 6 };

const ffmpeg = Bun.which("ffmpeg") ?? "";
const off = hwaccel({ mode: "off" }, undefined);
const probe = ffprobe();
const item = { imdbId: "tt0000001" as const, kind: "movie" as const, title: "Clip", ids: {} };

test.skipIf(!ffmpeg)(
  "enricher: sheets + json from a synthetic clip; second run skips, changed settings redo",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "tp-"));
    const video = join(dir, "Clip (2020).mkv");
    // 40 s of test pattern, a keyframe every second.
    const gen = Bun.spawn(
      [ffmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=1", "-t", "40", "-g", "1", video],
      { stderr: "pipe" },
    );
    expect(await gen.exited).toBe(0);

    const t: Target = { item, path: video, originalName: "x", releaseName: "x" };
    const e = trickplayEnricher({ ...cfg, interval: 5, width: 64 }, ffmpeg, off, probe);
    const first = await e.apply(t);
    expect(first).toBeOk({ status: "done", note: "64px/5s" });
    const p = trickplayPaths(video);
    const { size } = await stat(video);
    expect(await Bun.file(p.info).json()).toEqual({ interval: 5, cols: 10, rows: 10, size, width: 64, quality: 6 });
    expect((await readdir(p.dir)).toSorted()).toEqual(["Clip (2020).trickplay-0.jpg", "Clip (2020).trickplay.json"]);

    const second = await e.apply(t);
    expect(second._unsafeUnwrap().status).toBe("skipped");

    const wider = await trickplayEnricher({ ...cfg, interval: 5, width: 96 }, ffmpeg, off, probe).apply(t);
    expect(wider).toBeOk({ status: "done", note: "96px/5s" });
    expect((await Bun.file(p.info).json()).width).toBe(96);
  },
);

test("enricher: no ffmpeg is a skip, not a retry", async () => {
  const e = trickplayEnricher(cfg, undefined, off, probe);
  const t: Target = { item, path: "/nope.mkv", originalName: "x", releaseName: "x" };
  expect(await e.apply(t)).toBeOk({ status: "skipped", note: "ffmpeg not found" });
});
