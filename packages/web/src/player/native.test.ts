import { afterEach, expect, test } from "bun:test";
import type { MediaFile, SubtitleTrack } from "@skoop/contract";
import { aidOf, connectMpv, desktop, type MpvEvent, mpvPatch, sidOf } from "./native";

const track = (id: string, source: SubtitleTrack["source"]): SubtitleTrack => ({
  id,
  source,
  codec: "subrip",
  forced: false,
  sdh: false,
});
const file: MediaFile = {
  key: "movie",
  name: "movie.mkv",
  container: "mkv",
  size: 1,
  probed: true,
  indexed: true,
  audio: [],
  subtitles: [track("s0", "sidecar"), track("e3", "embedded"), track("s1", "sidecar"), track("e5", "embedded")],
  skips: [],
};
const prop = (name: string, value: string | null) => mpvPatch({ kind: "property", name, value });

test("mpv's numeric strings become seconds, and unavailable ones change nothing", () => {
  expect(prop("time-pos", "12.345000")).toEqual({ time: 12.345 });
  expect(prop("duration", "5400.000000")).toEqual({ duration: 5400 });
  expect(prop("demuxer-cache-time", "42.500000")).toEqual({ buffered: 42.5 });
  expect(prop("time-pos", null)).toEqual({});
  expect(prop("duration", "nonsense")).toEqual({});
});

test("pause is the paused state, and a cache stall or a seek is waiting", () => {
  expect(prop("pause", "yes")).toEqual({ paused: true });
  expect(prop("pause", "no")).toEqual({ paused: false });
  expect(prop("paused-for-cache", "yes")).toEqual({ waiting: true });
  expect(prop("paused-for-cache", "no")).toEqual({ waiting: false });
  expect(prop("seeking", "yes")).toEqual({ waiting: true });
  expect(prop("seeking", "no")).toEqual({});
});

test("the first frame after a load or seek ends waiting, and the end of the file ends playback", () => {
  expect(mpvPatch({ kind: "playback-restart" })).toEqual({ waiting: false, ended: false });
  expect(prop("eof-reached", "yes")).toEqual({ ended: true });
  expect(mpvPatch({ kind: "end-file", reason: "eof", error: null })).toEqual({ paused: true, ended: true });
  expect(mpvPatch({ kind: "end-file", reason: "stop", error: null })).toEqual({});
  expect(mpvPatch({ kind: "end-file", reason: "error", error: "unrecognized file format" })).toEqual({
    error: "unrecognized file format",
  });
});

test("volume and mute are not echoed back into the page", () => {
  expect(prop("volume", "50.000000")).toEqual({});
  expect(prop("mute", "yes")).toEqual({});
});

test("the audio track is numbered from 1 in the file's order", () => {
  expect(aidOf(0)).toBe("1");
  expect(aidOf(2)).toBe("3");
});

test("an embedded subtitle is numbered among the embedded ones, a sidecar has no number, none is off", () => {
  expect(sidOf(file, "e3")).toBe("1");
  expect(sidOf(file, "e5")).toBe("2");
  expect(sidOf(file, "s1")).toBeUndefined();
  expect(sidOf(file, undefined)).toBe("no");
});

afterEach(() => Reflect.deleteProperty(globalThis, "window"));

test("a desktop shell below the page's IPC level, or one that reports none, is used as a browser", () => {
  const tauri = {};
  Object.assign(globalThis, { window: { __TAURI__: tauri } });
  expect(desktop()).toBeUndefined();
  Object.assign(globalThis, { window: { __TAURI__: tauri, skoopDesktop: { ipc: 0, version: "0.0.9" } } });
  expect(desktop()).toBeUndefined();
  Object.assign(globalThis, { window: { __TAURI__: tauri, skoopDesktop: { ipc: 1, version: "0.1.0" } } });
  expect(desktop()).toBe(tauri);
});

test("a file the shell will not open, and events it will not send, are heard as a file that failed", async () => {
  const refuse = (cmd: string) => Promise.reject(`Command ${cmd} not allowed by ACL`);
  Object.assign(globalThis, {
    window: {
      __TAURI__: { core: { invoke: refuse }, event: { listen: () => refuse("listen") } },
      skoopDesktop: { ipc: 1, version: "0.1.0" },
    },
  });
  const heard: MpvEvent[] = [];
  const mpv = connectMpv();
  mpv?.listen(
    (e) => void heard.push(e),
    () => {},
  );
  mpv?.set("volume", "50");
  mpv?.command(["loadfile", "x"], (e) => void heard.push(e));
  await Bun.sleep(0);
  const failed = (cmd: string) => ({
    error: `The desktop app could not play this: Command ${cmd} not allowed by ACL`,
  });
  expect(heard.map(mpvPatch)).toEqual([failed("listen"), failed("mpv_command")]);
});
