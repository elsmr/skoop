import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffprobe, segments } from "@skoop/core";
import "@skoop/core/test";
import { type Body, hls, type Layout } from "./hls";
import { boxes } from "./mp4";

const ffmpeg = Bun.which("ffmpeg") ?? "";
const probe = ffprobe();

// 20 s at 5 fps, a keyframe every 2 s, two B-frames: ten keyframes 0,2,…,18
// (older ffmpeg lands them 5 ms late), offset 0.401 s. Target 6 s → four
// segments, three keyframes each. Expectations below are read off the probe.
const clip = async (size = "32x18", ext = "mkv") => {
  const dir = await mkdtemp(join(tmpdir(), "hls-"));
  const path = join(dir, `clip.${ext}`);
  const gen = Bun.spawn(
    [
      ffmpeg,
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${size}:rate=5`,
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "20",
      "-g",
      "10",
      "-sc_threshold",
      "0",
      "-bf",
      "2",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-c:a",
      "ac3",
      "-b:a",
      "64k",
      path,
    ],
    { stderr: "pipe" },
  );
  expect(await gen.exited).toBe(0);
  const kf = (await probe.keyframes(path))._unsafeUnwrap();
  if (!kf) return undefined;
  return { path, layout: { offset: kf.offset, times: kf.times, segments: segments(kf, 20, 6) } };
};

const args = (path: string, offset: number, o: { ss?: number; aac: boolean }) => [
  "-v",
  "error",
  "-nostdin",
  "-noaccurate_seek",
  ...(o.ss !== undefined ? ["-ss", String(o.ss)] : []),
  "-i",
  path,
  "-map",
  "0:v:0",
  "-map",
  "0:a:0",
  "-c:v",
  "copy",
  ...(o.aac ? ["-c:a", "aac", "-ac", "2"] : ["-c:a", "copy"]),
  "-copyts",
  "-avoid_negative_ts",
  "disabled",
  ...(offset > 0 ? ["-output_ts_offset", String(offset)] : []),
  "-movflags",
  "frag_keyframe+delay_moov+default_base_moof+frag_discont",
  "-use_editlist",
  "0",
  "-f",
  "mp4",
  "pipe:1",
];

const bytes = async (b: Body) => new Uint8Array(await new Response(b).arrayBuffer());

// Fragment times of a segment, read through the same splitter behind its init.
const times = async (init: Uint8Array<ArrayBuffer>, segment: Uint8Array<ArrayBuffer>) => {
  const out = await Array.fromAsync(boxes(new Blob([init, segment]).stream()));
  return out.flatMap((b) => (b.kind === "fragment" ? [b.pts] : []));
};

test.skipIf(!ffmpeg || !probe.available)("hls: segments in order share one run; a seek restarts it", async () => {
  const c = await clip();
  if (!c) return;
  const k = c.layout.times;
  expect(k).toHaveLength(10);
  expect(c.layout.segments).toEqual([
    { start: k[0] ?? -1, end: k[3] ?? -1 },
    { start: k[3] ?? -1, end: k[6] ?? -1 },
    { start: k[6] ?? -1, end: k[9] ?? -1 },
    { start: k[9] ?? -1, end: 20 },
  ]);
  // Fragment pts of keyframes i..j, as the muxer writes them: offset applied.
  const pts = (...idx: number[]) => idx.map((i) => Math.round(((k[i] ?? 0) + c.layout.offset) * 1000) / 1000);
  // Where a jump to the segment starting at keyframe i seeks: just past the keyframe before it.
  const ss = (i: number) => (k[i - 1] ?? 0) + 3 / 23 + 0.005;
  const spawned: (number | undefined)[] = [];
  const runs = hls((path: string, o) => {
    spawned.push(o.ss);
    return Bun.spawn([ffmpeg, ...args(path, c.layout.offset, o)], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  });
  const t = { key: c.path, file: c.path, aac: false, layout: c.layout };

  // The init segment is prepended with ftyp+moov only; fragments follow in the segments.
  const init = (await runs.init("a", t))._unsafeUnwrap();
  expect(String.fromCharCode(...init.subarray(4, 8))).toBe("ftyp");
  expect(await times(init, new Uint8Array())).toEqual([]);

  const s0 = await bytes((await runs.segment("a", t, 0))._unsafeUnwrap());
  const s1 = await bytes((await runs.segment("a", t, 1))._unsafeUnwrap());
  expect(await times(init, s0)).toEqual(pts(0, 1, 2));
  expect(await times(init, s1)).toEqual(pts(3, 4, 5));
  expect(spawned).toEqual([undefined]);

  // Asked again for the segment it just served (a player resuming a lost
  // connection), the run stands and the bytes are the same ones.
  expect(await bytes((await runs.segment("a", t, 1))._unsafeUnwrap())).toEqual(s1);
  expect(spawned).toEqual([undefined]);

  // A jump: new run asked for just past the keyframe before segment 3's (fftools
  // seeks ~130 ms early on Matroska with B-frames), landing on it, not the one before that.
  const s3 = await bytes((await runs.segment("a", t, 3))._unsafeUnwrap());
  expect(await times(init, s3)).toEqual(pts(9));
  expect(spawned).toEqual([undefined, ss(9)]);

  // Another viewer on the same file gets its own run; the init is shared.
  const s2 = await bytes((await runs.segment("b", t, 2))._unsafeUnwrap());
  expect(await times(init, s2)).toEqual(pts(6, 7, 8));
  expect(spawned).toEqual([undefined, ss(9), ss(6)]);
  // Its segment came back once its own last fragment had, not the next one's.
  const seq = await bytes((await runs.segment("b", t, 3))._unsafeUnwrap());
  expect(await times(init, seq)).toEqual(pts(9));
  expect(spawned.length).toBe(3);
  expect((await runs.init("b", t))._unsafeUnwrap()).toBe(init);

  expect(await runs.segment("a", t, 4)).toBeErr({ scope: "not-found", message: "no segment 4" });

  // Eight viewers fit; the ninth evicts the least recently served ("b"), so
  // its next in-order segment, free a moment ago, costs a spawn.
  for (const v of ["c", "d", "e", "f", "g", "h"]) (await runs.segment(v, t, 0))._unsafeUnwrap();
  const before = spawned.length;
  (await runs.segment("i", t, 0))._unsafeUnwrap();
  (await runs.segment("b", t, 3))._unsafeUnwrap();
  expect(spawned.length).toBe(before + 2);
  runs.close();
});

// When the first audio sample of a segment plays, read through ffprobe behind its init.
const audioStart = async (init: Uint8Array<ArrayBuffer>, segment: Uint8Array<ArrayBuffer>) => {
  const p = Bun.spawn(
    ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "packet=pts_time", "-of", "csv=p=0", "-"],
    { stdin: new Blob([init, segment]), stdout: "pipe" },
  );
  return Number((await new Response(p.stdout).text()).split("\n")[0]);
};

test.skipIf(!ffmpeg || !probe.available)(
  "hls: a segment from a fresh run carries the same audio as one from a run already going",
  async () => {
    const c = await clip("32x18", "mp4");
    if (!c) return;
    const runs = hls((path: string, o) =>
      Bun.spawn([ffmpeg, ...args(path, c.layout.offset, o)], { stdin: "ignore", stdout: "pipe", stderr: "pipe" }),
    );
    const t = { key: c.path, file: c.path, aac: false, layout: c.layout };
    const init = (await runs.init("a", t))._unsafeUnwrap();
    for (const n of [0, 1]) (await runs.segment("a", t, n))._unsafeUnwrap();
    const going = await bytes((await runs.segment("a", t, 2))._unsafeUnwrap());
    const fresh = await bytes((await runs.segment("b", t, 2))._unsafeUnwrap());
    expect(await audioStart(init, fresh)).toBe(await audioStart(init, going));
    runs.close();
  },
);

test.skipIf(!ffmpeg || !probe.available)("hls: a remux that ends before the segment does is an error", async () => {
  const c = await clip();
  if (!c) return;
  // Output cut at 3 s, inside segment 0 (keyframes 0, 2, 4), as a killed ffmpeg leaves it.
  const runs = hls((path: string, o) => {
    const a = args(path, c.layout.offset, o);
    return Bun.spawn([ffmpeg, ...a.slice(0, -1), "-t", "3", ...a.slice(-1)], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  });
  const r = await runs.segment("a", { key: c.path, file: c.path, aac: false, layout: c.layout }, 0);
  expect(
    r.isErr() ||
      (await bytes(r.value).then(
        () => "complete",
        () => "errored",
      )),
  ).not.toBe("complete");
  runs.close();
});

test.skipIf(!ffmpeg || !probe.available)(
  "hls: an aborted request kills its run; the one queued behind starts",
  async () => {
    const c = await clip();
    if (!c) return;
    const procs: Bun.Subprocess<"ignore", "pipe", "pipe">[] = [];
    const runs = hls((path: string, o) => {
      const p = Bun.spawn([ffmpeg, ...args(path, c.layout.offset, o)], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      procs.push(p);
      return p;
    });
    const t = { key: c.path, file: c.path, aac: false, layout: c.layout };
    const init = (await runs.init("a", t))._unsafeUnwrap();
    const ac = new AbortController();
    const first = runs.segment("a", t, 1, ac.signal);
    const behind = runs.segment("a", t, 3);
    while (procs.length < 2) await Bun.sleep(1);
    ac.abort();
    // Aborted before its first fragment it fails outright; after, its stream does.
    const r = await first;
    expect(
      r.isErr() ||
        (await bytes(r.value).then(
          () => false,
          () => true,
        )),
    ).toBe(true);
    const last = Math.round(((c.layout.times[9] ?? 0) + c.layout.offset) * 1000) / 1000;
    expect(await times(init, await bytes((await behind)._unsafeUnwrap()))).toEqual([last]);
    expect(procs.length).toBe(3);
    expect(procs[1]?.killed).toBe(true);
    // A request whose client is already gone does not spawn at all.
    const dead = AbortSignal.abort();
    expect((await runs.segment("a", t, 1, dead)).isErr()).toBe(true);
    expect(procs.length).toBe(3);
    runs.close();
  },
);

test.skipIf(!ffmpeg || !probe.available)(
  "hls: a run parked on a full pipe is gone once the viewer seeks away",
  async () => {
    // Large enough that ffmpeg blocks on the pipe after the first segment.
    const c = await clip("1280x720");
    if (!c) return;
    const procs: Bun.Subprocess<"ignore", "pipe", "pipe">[] = [];
    const runs = hls((path: string, o) => {
      const p = Bun.spawn([ffmpeg, ...args(path, c.layout.offset, o)], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      procs.push(p);
      return p;
    });
    const t = { key: c.path, file: c.path, aac: false, layout: c.layout };
    (await runs.segment("a", t, 0))._unsafeUnwrap();
    await Bun.sleep(200);
    expect(await Promise.race([procs[0]?.exited, Bun.sleep(10).then(() => "blocked")])).toBe("blocked");
    (await runs.segment("a", t, 3))._unsafeUnwrap();
    expect(await Promise.race([procs[0]?.exited, Bun.sleep(2000).then(() => "leaked")])).not.toBe("leaked");
    runs.close();
  },
);

test.skipIf(!ffmpeg || !probe.available)(
  "hls: a stale index that puts a boundary off a keyframe is an error",
  async () => {
    const c = await clip();
    if (!c) return;
    const stale: Layout = { ...c.layout, segments: [{ start: 1, end: 1.5 }] };
    const runs = hls((path: string, o) =>
      Bun.spawn([ffmpeg, ...args(path, c.layout.offset, o)], { stdin: "ignore", stdout: "pipe", stderr: "pipe" }),
    );
    const r = await runs.segment("a", { key: c.path, file: c.path, aac: false, layout: stale }, 0);
    expect(r.isErr() && r.error.message).toMatch(/keyframe index is stale/);
    runs.close();
  },
);
