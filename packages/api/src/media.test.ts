import { expect, jest, setSystemTime, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaItem, Probe, Stream, TorrentReader } from "@skoop/contract";
import { configureLog, ffprobe, type InflightFile } from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import { attemptAsync, errAsync, fail, fromSafe, okAsync } from "@skoop/std/result";
import { hlsCodecs, media, stripsDolbyVision, toVtt } from "./media";
import { probeCache } from "./scan";

const s = (p: Partial<Stream> & Pick<Stream, "type" | "codec">): Stream => ({
  index: 0,
  default: true,
  forced: false,
  ...p,
});

test("hlsCodecs: RFC 6381 for what the remux emits", () => {
  const hevc10 = s({ type: "video", codec: "hevc", profile: "Main 10", level: 150, pixFmt: "yuv420p10le" });
  const eac3 = s({ type: "audio", codec: "eac3" });
  expect(hlsCodecs(hevc10, eac3, false)).toBe("hvc1.2.4.L150.B0,ec-3");
  expect(hlsCodecs(hevc10, eac3, true)).toBe("hvc1.2.4.L150.B0,mp4a.40.2");
  expect(hlsCodecs(s({ type: "video", codec: "h264", profile: "High", level: 41 }), undefined, false)).toBe(
    "avc1.640029",
  );
  expect(
    hlsCodecs(
      s({ type: "video", codec: "av1", level: 13, pixFmt: "yuv420p10le" }),
      s({ type: "audio", codec: "opus" }),
      false,
    ),
  ).toBe("av01.0.13M.10,opus");
  expect(hlsCodecs(s({ type: "video", codec: "mpeg2video" }), eac3, false)).toBeUndefined();
  expect(hlsCodecs(undefined, eac3, false)).toBeUndefined();
});

test("srt becomes vtt: header, dot millis, no cue numbers, tags kept", () => {
  const srt =
    "\uFEFF1\r\n00:01:15,534 --> 00:01:17,660\r\n<i>Hello</i>\r\nworld\r\n\r\n2\r\n00:01:24,334 --> 00:01:25,710\r\nBye\r\n";
  expect(toVtt(srt.replace(/\r\n/g, "\n"), "srt")).toBe(
    "WEBVTT\n\n00:01:15.534 --> 00:01:17.660\n<i>Hello</i>\nworld\n\n00:01:24.334 --> 00:01:25.710\nBye\n",
  );
});

test("ass dialogue is flattened to timed text", () => {
  const ass = [
    "[Script Info]",
    "Title: x",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    "Dialogue: 0,0:01:15.53,0:01:17.66,Default,,0,0,0,,{\\an8}Hello,\\Nworld",
    "Dialogue: 0,0:01:18.00,0:01:19.00,Default,,0,0,0,,{\\an1\\i1}Low left",
  ].join("\n");
  expect(toVtt(ass, "ass")).toBe(
    "WEBVTT\n\n00:01:15.530 --> 00:01:17.660 line:10%\nHello,\nworld\n\n00:01:18.000 --> 00:01:19.000 align:start\nLow left\n",
  );
});

test("the remux drops Dolby Vision layers only where a base layer stands on its own", () => {
  const dv = (compat: number) => s({ type: "video", codec: "hevc", hdr: "dv", dv: { profile: 7, compat } });
  expect(stripsDolbyVision(dv(6))).toBe(true);
  expect(stripsDolbyVision(dv(1))).toBe(true);
  expect(stripsDolbyVision(dv(0))).toBe(false);
  expect(stripsDolbyVision(s({ type: "video", codec: "hevc", hdr: "dv" }))).toBe(true);
  expect(stripsDolbyVision(s({ type: "video", codec: "hevc", hdr: "hdr10" }))).toBe(false);
  expect(stripsDolbyVision(s({ type: "video", codec: "av1", hdr: "dv" }))).toBe(false);
  expect(stripsDolbyVision(undefined)).toBe(false);
});

// A movie with one file still downloading, every read on it waiting for a
// piece that never comes, as after its torrent is removed.
const downloading = (
  keyframesFromCues: Probe["keyframesFromCues"],
  streams: Probe["streams"] = () => okAsync(undefined),
  more: Partial<InflightFile> = {},
) => {
  const film: MediaItem = { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };
  const open = new Set<TorrentReader>();
  const background: boolean[] = [];
  const reader = (): TorrentReader => {
    const waiting: (() => void)[] = [];
    const r: TorrentReader = {
      size: 1000,
      read: () =>
        attemptAsync("test", new Promise<Uint8Array>((_, reject) => waiting.push(() => reject(new Error("closed"))))),
      close: async () => {
        open.delete(r);
        for (const w of waiting) w();
      },
    };
    open.add(r);
    return r;
  };
  const state = { downloading: true };
  const file: InflightFile = {
    path: "/dl/Harbor.Lights.2017.mkv",
    bytes: 1000,
    doneBytes: 0,
    key: "movie",
    id: "fake:X:Harbor.Lights.2017.mkv",
    sidecars: [],
    open: (_, opts) => (background.push(opts?.background ?? false), okAsync(reader())),
    reannounce: () => okAsync(undefined),
    stageSubtitles: () => okAsync(undefined),
    ...more,
  };
  const probe: Probe = {
    streams,
    subtitleTracks: () => okAsync(undefined),
    keyframes: () => okAsync(undefined),
    keyframesFromCues,
  };
  const m = media(
    {
      lib: { movies: [mkdtempSync(join(tmpdir(), "skoop-media-"))], series: [] },
      inflight: () => okAsync(state.downloading ? [file] : []),
      inflightIndexes: new Map(),
      reindex: () => okAsync({ queued: 0 }),
    },
    () => okAsync(film),
    probeCache(probe, undefined),
    probe,
  );
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return { m, open, background, state, settle, files: () => m.files(film.imdbId) };
};

test("media: the follower reads in the background, the index in the foreground; a download that stops downloading has every reader open on its file closed", async () => {
  jest.useFakeTimers();
  const d = downloading((_, cues) => cues.read(0, 16).map(() => undefined));
  expect(unwrap(await d.files()).map((f) => f.downloading)).toEqual([{ downloaded: 0, ready: false }]);
  expect(d.open.size).toBe(2);
  expect(d.background.filter(Boolean)).toHaveLength(1);
  expect(d.background).toHaveLength(2);

  d.state.downloading = false;
  jest.advanceTimersByTime(10_000);
  await d.settle();
  expect(d.open.size).toBe(0);
  d.m.close();
  jest.useRealTimers();
});

test("media: an index that failed on a read is tried again on the next sight, one the file's cues refused is not", async () => {
  const failures = [fail("builtin", "read: reset", new Error("reset")), fail("matroska", "stream: no Cues")];
  const tries = { n: 0 };
  const d = downloading((_, cues) => {
    const f = failures[tries.n++] ?? fail("test", "asked again");
    return attemptAsync("test", cues.close()).andThen(() => errAsync(f));
  });
  for (let i = 0; i < 3; i++) {
    unwrap(await d.files());
    await d.settle();
  }
  expect(tries.n).toBe(2);
  d.m.close();
});

test("media: the loopback secret is in no log line, though ffprobe's command line is", async () => {
  const p = ffprobe();
  if (!p.available) return;
  const lines: string[] = [];
  configureLog({ level: "debug", sinks: [(_, msg, fields) => lines.push(JSON.stringify([msg, fields]))] });
  const d = downloading((_, cues) => cues.read(0, 16).map(() => undefined), p.streams);
  unwrap(await d.files());
  d.m.close();
  configureLog({ level: "info", sinks: [] });
  const urls = lines.join("\n").match(/http:\/\/127\.0\.0\.1:\d+\/[^/"]+/g) ?? [];
  expect(urls.length).toBeGreaterThan(0);
  expect(urls.filter((u) => !u.endsWith("/<redacted>"))).toEqual([]);
});

test("media: a file still downloading is offered for play once its subtitles are staged, or ten seconds after its first sight", async () => {
  const whole: TorrentReader = {
    size: 1000,
    read: (offset, length) => okAsync(new Uint8Array(Math.min(length, 1000 - offset))),
    close: () => Promise.resolve(),
  };
  const playable = (stageSubtitles: InflightFile["stageSubtitles"]) =>
    downloading(
      () => okAsync({ offset: 0, times: [0, 2], positions: [0, 500] }),
      () => okAsync({ duration: 4, streams: [] }),
      { open: () => okAsync(whole), stageSubtitles },
    );
  const ready = async (d: ReturnType<typeof playable>) => {
    await d.settle();
    return unwrap(await d.files())[0]?.downloading?.ready;
  };

  const staging = Promise.withResolvers<undefined>();
  const fetched = playable(() => fromSafe(staging.promise));
  expect([await ready(fetched), await ready(fetched)]).toEqual([false, false]);
  staging.resolve(undefined);
  expect(await ready(fetched)).toBe(true);
  fetched.m.close();

  const stuck = playable(() => fromSafe(new Promise<undefined>(() => {})));
  expect(await ready(stuck)).toBe(false);
  setSystemTime(new Date(Date.now() + 10_000));
  expect(await ready(stuck)).toBe(true);
  setSystemTime();
  stuck.m.close();
});

test("media: a file still downloading asks for more peers on its first sight, and again only while its bytes arrive slower than it plays", async () => {
  const asks = async (duration: number) => {
    const asked = { n: 0 };
    const head: TorrentReader = {
      size: 1000,
      read: (offset, length) => okAsync(new Uint8Array(Math.max(0, Math.min(length, 900 - offset)))),
      close: () => Promise.resolve(),
    };
    const d = downloading(
      () => okAsync(undefined),
      () => okAsync({ duration, streams: [] }),
      {
        open: () => okAsync(head),
        reannounce: () => {
          asked.n++;
          return okAsync(undefined);
        },
      },
    );
    unwrap(await d.files());
    await d.settle();
    unwrap(await d.files());
    const first = asked.n;
    setSystemTime(new Date(Date.now() + 30_000));
    unwrap(await d.files());
    setSystemTime();
    d.m.close();
    return [first, asked.n];
  };
  expect(await asks(4)).toEqual([1, 2]);
  expect(await asks(1000)).toEqual([1, 1]);
});
