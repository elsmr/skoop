import { stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import * as v from "valibot";
import { attemptAsync, okAsync, parseJson, type RA } from "../result";

export type TrickplayConfig = {
  interval: number;
  width: number;
  tile: number;
  quality: number;
  hwaccel_device?: string;
};

// Geometry the player needs to map a time onto a sheet cell; thumb height
// and sheet count follow from the image size and the file's duration.
export const TrickplayInfo = v.object({
  interval: v.number(),
  cols: v.number(),
  rows: v.number(),
  // The file the sheets were cut from; sheets for a replaced file are ignored.
  size: v.optional(v.number()),
  // The settings they were cut with; the enricher redoes sheets whose settings changed.
  width: v.optional(v.number()),
  quality: v.optional(v.number()),
});
export type TrickplayInfo = v.InferOutput<typeof TrickplayInfo>;

// Derived files sit in a dot-folder inside the title folder: invisible to
// media servers and `organize`, gone with the folder on delete.
export const derived = (video: string, suffix: string) =>
  join(dirname(video), ".skoop", `${basename(video).replace(/\.[^.]+$/, "")}.${suffix}`);

// Everything under .skoop/ that belongs to a video, for deleting with it.
export const derivedOf = (video: string): RA<string[]> => {
  const base = derived(video, "");
  return attemptAsync(
    "library",
    Array.fromAsync(new Bun.Glob(`${basename(base)}*`).scan({ cwd: dirname(base), absolute: true })),
  ).orElse(() => okAsync([]));
};

// The info next to the file, or nothing when absent, unreadable or cut from
// a different file of the same name.
export const readTrickplay = (video: string): RA<TrickplayInfo | undefined> =>
  attemptAsync("trickplay", Promise.all([stat(video), Bun.file(trickplayPaths(video).info).text()]))
    .andThen(([s, text]) =>
      parseJson("trickplay", TrickplayInfo, text).map((t) =>
        t.size === undefined || t.size === s.size ? t : undefined,
      ),
    )
    .orElse(() => okAsync(undefined));

export const trickplayPaths = (video: string) => {
  const base = derived(video, "trickplay");
  const dir = dirname(base);
  // Sheets land in `tmp` first so a killed run never leaves a half set that looks complete.
  return { dir, info: `${base}.json`, sheet: (n: number | "%d") => `${base}-${n}.jpg`, tmp: `${base}.tmp` };
};

// Keyframes only: the demuxer drops the other packets and the decoder never
// sees them, which is what makes a 4K HEVC pass cost seconds per hour instead
// of minutes. With a VAAPI device the keyframes are also scaled on the GPU
// before download; 4K 10-bit decode is otherwise the whole cost.
export const ffmpegArgs = (cfg: TrickplayConfig, input: string, pattern: string, device?: string) => [
  "-v",
  "error",
  "-nostdin",
  ...(device ? ["-hwaccel", "vaapi", "-hwaccel_device", device, "-hwaccel_output_format", "vaapi"] : []),
  "-discard",
  "nokey",
  "-skip_frame",
  "nokey",
  "-i",
  input,
  "-vf",
  [
    `fps=1/${cfg.interval}`,
    device ? `scale_vaapi=w=${cfg.width}:h=-2:format=nv12,hwdownload,format=nv12` : `scale=${cfg.width}:-2`,
    `tile=${cfg.tile}x${cfg.tile}`,
  ].join(","),
  "-q:v",
  String(cfg.quality),
  "-an",
  "-sn",
  "-dn",
  "-start_number",
  "0",
  pattern,
];
