import { expect, test } from "bun:test";
import { ffmpegArgs, trickplayPaths } from "./trickplay";
import { posix } from "../test";

const cfg = { interval: 15, width: 240, tile: 10, quality: 6 };

test("paths: dot-folder beside the video, stem shared with the sheets", () => {
  const p = trickplayPaths("/lib/Movies/Harbor Lights (2017) [imdbid-tt1]/Harbor Lights (2017).mkv");
  expect(posix(p.dir)).toBe("/lib/Movies/Harbor Lights (2017) [imdbid-tt1]/.skoop");
  expect(posix(p.info)).toBe(`${posix(p.dir)}/Harbor Lights (2017).trickplay.json`);
  expect(posix(p.sheet(3))).toBe(`${posix(p.dir)}/Harbor Lights (2017).trickplay-3.jpg`);
});

test("ffmpeg: keyframes only, one filter chain, numbered from zero", () => {
  const args = ffmpegArgs(cfg, "in.mkv", "out/%d.jpg");
  expect(args.slice(args.indexOf("-discard"), args.indexOf("-i"))).toEqual([
    "-discard",
    "nokey",
    "-skip_frame",
    "nokey",
  ]);
  expect(args).not.toContain("-hwaccel");
  expect(args[args.indexOf("-vf") + 1]).toBe("fps=1/15,scale=240:-2,tile=10x10");
  expect(args.slice(-3)).toEqual(["-start_number", "0", "out/%d.jpg"]);
});

test("ffmpeg: a GPU decodes and scales the keyframes, downloads only the thumbnails", () => {
  const args = ffmpegArgs(cfg, "in.mkv", "out/%d.jpg", { kind: "vaapi", device: "/dev/dri/renderD128" });
  expect(args.slice(args.indexOf("-init_hw_device"), args.indexOf("-discard"))).toEqual([
    "-init_hw_device",
    "vaapi=hw:/dev/dri/renderD128",
    "-hwaccel",
    "vaapi",
    "-hwaccel_output_format",
    "vaapi",
    "-filter_hw_device",
    "hw",
  ]);
  expect(args[args.indexOf("-vf") + 1]).toBe(
    "fps=1/15,scale_vaapi=w=240:h=-2:format=nv12,hwdownload,format=nv12,tile=10x10",
  );
});
