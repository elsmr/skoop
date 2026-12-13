import { expect, jest, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaItem, Probe, Stream, TorrentReader } from "@skoop/contract";
import type { InflightFile } from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import { attemptAsync, okAsync } from "@skoop/std/result";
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

test("media: a download that stops downloading has every reader open on its file closed", async () => {
  jest.useFakeTimers();
  const film: MediaItem = { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };
  const open = new Set<TorrentReader>();
  // Every read waits on a piece that never comes, as after the torrent is removed.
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
    open: () => okAsync(reader()),
  };
  const probe: Probe = {
    streams: () => okAsync(undefined),
    subtitleTracks: () => okAsync(undefined),
    keyframes: () => okAsync(undefined),
    keyframesFromCues: (_, cues) => cues.read(0, 16).map(() => undefined),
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
  expect(unwrap(await m.files(film.imdbId)).map((f) => f.downloading)).toEqual([{ downloaded: 0, ready: false }]);
  expect(open.size).toBe(2);

  state.downloading = false;
  jest.advanceTimersByTime(10_000);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(open.size).toBe(0);
  m.close();
  jest.useRealTimers();
});
