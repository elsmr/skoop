// Benchmarks for the hot paths: the pure parsers and the ffmpeg passes that
// dominate `enrich`. `bun run bench` prints a table; `--json <file>` also
// writes github-action-benchmark's customSmallerIsBetter rows, so a push to
// main is compared against the last. Fixtures are synthetic, generated once
// into the OS temp dir with the ffmpeg on PATH (about a minute the first time).
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measure } from "mitata";
import { boxes } from "../packages/api/src/mp4";
import { hwaccel } from "../packages/core/src/adapters/hwaccel";
import { ffprobe } from "../packages/core/src/adapters/probe";
import { cuePoints } from "../packages/core/src/plan/matroska";
import { CHROMA_RATE, sharedRun } from "../packages/core/src/plan/skips";
import { ffmpegArgs } from "../packages/core/src/plan/trickplay";

const ffmpeg = Bun.which("ffmpeg") ?? process.exit(1);
const dir = join(tmpdir(), "skoop-bench");
await mkdir(dir, { recursive: true });

// A fixture is made once and reused across runs; the name carries its recipe.
const fixture = async (name: string, args: string[]) => {
  const out = join(dir, name);
  if (!(await Bun.file(out).exists())) await Bun.$`${ffmpeg} -v error -y ${args} ${out}`.quiet();
  return out;
};
// Textured 1080p so the decoder has real work, at the GOP length releases use.
const video = (codec: string, pixFmt: string) =>
  `-f lavfi -i testsrc2=size=1920x1080:rate=24 -t 30 -g 48 -c:v ${codec} -preset ultrafast -pix_fmt ${pixFmt}`.split(
    " ",
  );
const h264 = await fixture("h264-30s.mkv", video("libx264", "yuv420p"));
const hevc = await fixture("hevc10-30s.mkv", [...video("libx265", "yuv420p10le"), "-x265-params", "log-level=none"]);
// Two hours of cues at a size that encodes in seconds; MP4 has no cues, so it takes the packet scan.
const long = await fixture(
  "long-2h.mkv",
  "-f lavfi -i testsrc=size=16x16:rate=24 -t 7200 -c:v libx264 -preset ultrafast -g 48".split(" "),
);
const longMp4 = await fixture("long-2h.mp4", ["-i", long, "-c", "copy"]);
const fmp4 = new Uint8Array(
  await Bun.$`${ffmpeg} -v error -i ${h264} -c copy -movflags frag_keyframe+empty_moov+default_base_moof -f mp4 pipe:1`
    .quiet()
    .then((r) => r.stdout),
);

// Five minutes of chromaprint frames a side, one's tail planted in the other's head.
const frames = (n: number, seed: number) => {
  const out = new Uint32Array(n);
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) {
    x = (x * 1664525 + 1013904223) >>> 0;
    out[i] = x;
  }
  return out;
};
const FIVE_MIN = Math.round(300 * CHROMA_RATE);
const a = frames(FIVE_MIN, 1);
const b = frames(FIVE_MIN, 2);
b.set(a.subarray(FIVE_MIN - 700, FIVE_MIN), 100);

const tp = { interval: 10, width: 320, tile: 10, quality: 6 };
const { active } = await hwaccel({ mode: "auto" }, ffmpeg)
  .detect()
  .then((r) => r._unsafeUnwrap());
const probe = ffprobe();
const pixFmt = async (path: string) =>
  (await probe.streams(path)).unwrapOr(undefined)?.streams.find((s) => s.type === "video")?.pixFmt;
const sheets = async (input: string, hw = active) => {
  const out = join(dir, "tp");
  await rm(out, { recursive: true, force: true });
  await mkdir(out);
  await Bun.$`${ffmpeg} ${ffmpegArgs(tp, input, join(out, "%d.jpg"), hw, hw && (await pixFmt(input)))}`.quiet();
};

// A process per sample: a handful is enough, and mitata's default dozen
// would turn each row into half a minute.
const SLOW = { min_samples: 5, min_cpu_time: 0, warmup_samples: 1 };
// mitata awaits only real Promises; a ResultAsync would be fired and forgotten.
const awaited =
  <T>(f: () => PromiseLike<T>) =>
  async () =>
    await f();
const benches: [string, () => unknown, object?][] = [
  ["sharedRun 5min×5min", () => sharedRun(a, b, { minFrames: 40 })],
  ["cuePoints 2h mkv", awaited(() => cuePoints(long))],
  [
    "mp4 boxes 30s fmp4",
    async () => {
      for await (const _ of boxes(new Blob([fmp4]).stream()));
    },
  ],
  ["keyframes via cues (2h mkv)", awaited(() => probe.keyframes(long, 7200)), SLOW],
  ["keyframes via packets (2h mp4)", awaited(() => probe.keyframes(longMp4, 7200)), SLOW],
  ["trickplay h264 30s software", () => sheets(h264, undefined), SLOW],
  ["trickplay hevc10 30s software", () => sheets(hevc, undefined), SLOW],
  ...(active
    ? ([
        [`trickplay h264 30s ${active.kind}`, () => sheets(h264), SLOW],
        [`trickplay hevc10 30s ${active.kind}`, () => sheets(hevc), SLOW],
      ] as const)
    : []),
];

const ms = (ns: number) => (ns / 1e6).toFixed(ns < 1e7 ? 3 : 1).padStart(9);
const rows = [];
for (const [name, fn, opts] of benches) {
  const s = await measure(fn, opts);
  rows.push({ name, unit: "ms", value: s.p50 / 1e6, range: `p99 ${(s.p99 / 1e6).toFixed(2)}` });
  console.log(`${name.padEnd(34)} p50 ${ms(s.p50)} ms   p99 ${ms(s.p99)} ms   (${s.samples.length} samples)`);
}
const at = process.argv.indexOf("--json");
if (at !== -1) await Bun.write(process.argv[at + 1] ?? "bench.json", JSON.stringify(rows, null, 2));
