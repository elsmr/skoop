import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { okAsync } from "@skoop/std/result";
import { DEFAULT_SUBTITLES, lookStyle } from "@skoop/subtitles";
import { downloadFront, mpvMedia, subtitleProps } from "./mpv";
import type { MpvEvent } from "./native";
import { seeker } from "./seeker";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

const prop = (name: string, value: string | null): MpvEvent => ({ kind: "property", name, value });
const LANDED: MpvEvent = { kind: "playback-restart" };
const rig = () => {
  const sent: string[] = [];
  const media = mpvMedia({
    command: (args) => void sent.push(args.join(" ")),
    set: (name, value) => void sent.push(`${name}=${value}`),
    get: () => okAsync([]),
    listen: () => () => {},
  });
  const seeks = seeker({ late: () => {}, refused: () => {} });
  seeks.attach(media);
  media.load(100, false);
  media.hear({ kind: "file-loaded" });
  media.hear(LANDED);
  const hear = (e: MpvEvent) => {
    const news = media.hear(e);
    if (e.kind === "playback-restart") seeks.landed();
    return news;
  };
  return { media, seeks, sent, hear };
};

test("a held skip over mpv: one seek in flight, the last target wins, and playback resumes once it settles", () => {
  const { seeks, sent, hear } = rig();
  seeks.hold(true);
  [110, 120, 130].forEach(seeks.to);
  expect(sent).toEqual(["pause=yes", "seek 110 absolute+exact"]);
  hear(LANDED);
  expect(sent.at(-1)).toBe("seek 130 absolute+exact");
  seeks.to(130);
  seeks.settle();
  expect(sent.slice(3)).toEqual(["pause=no"]);
});

test("a file still opening is not seeked until it is there", () => {
  const { media, seeks, sent } = rig();
  media.load(0, false);
  seeks.to(50);
  expect(sent).toEqual([]);
  media.hear({ kind: "file-loaded" });
  seeks.pump();
  expect(sent).toEqual(["seek 50 absolute+exact"]);
});

test("the clock waits for a seek to land, so the place it left is never read as where it is", () => {
  const { media, hear } = rig();
  media.currentTime = 200;
  expect(hear(prop("time-pos", "101.5"))).toEqual({});
  expect(media.currentTime).toBe(200);
  hear(LANDED);
  expect(hear(prop("time-pos", "200.2"))).toEqual({ time: 200.2 });
});

test("the echo of a pause since taken back is no news; one from elsewhere, the window hiding, is", () => {
  const { media, hear } = rig();
  media.pause();
  void media.play();
  expect(hear(prop("pause", "yes"))).toEqual({});
  expect(media.paused).toBe(false);
  jest.advanceTimersByTime(1000);
  expect(hear(prop("pause", "yes"))).toEqual({ paused: true });
  expect(media.paused).toBe(true);
});

test("mpv stopping at the end is a pause, even right after play was asked for", () => {
  const { media, hear } = rig();
  void media.play();
  expect(hear(prop("eof-reached", "yes"))).toEqual({ ended: true, paused: true });
  expect(media.paused).toBe(true);
});

test("a file that will not open says so, and the pause it leaves behind is no news", () => {
  const { media, hear } = rig();
  media.load(10, true);
  jest.advanceTimersByTime(1000);
  expect(hear({ kind: "end-file", reason: "error", error: "loading failed" })).toEqual({ error: "loading failed" });
  expect(hear(prop("pause", "no"))).toEqual({});
  media.load(10, false);
  jest.advanceTimersByTime(1000);
  expect(hear(prop("pause", "yes"))).toEqual({ paused: true });
});

test("play at the end starts over, as a <video> does", () => {
  const { media, sent, hear } = rig();
  hear(prop("eof-reached", "yes"));
  void media.play();
  expect(sent).toEqual(["seek 0 absolute+exact", "pause=no"]);
});

test("the front of a download is what its playlist lists, until it lists everything", () => {
  const list = "#EXTM3U\n#EXTINF:6.000,\n0.m4s\n#EXTINF:4.500,\n1.m4s\n";
  expect(downloadFront(list)).toBe(10.5);
  expect(downloadFront("#EXTM3U\n")).toBe(0);
  expect(downloadFront(`${list}#EXT-X-ENDLIST\n`)).toBeUndefined();
});

const HD = { width: 1280, height: 720 };
test("the default style is a soft white line of the browser's size, 6% up", () => {
  expect(subtitleProps(DEFAULT_SUBTITLES, HD)).toEqual({
    "sub-font-size": "35.9",
    "sub-scale": "1",
    "sub-margin-y": "47",
    "sub-pos": "100",
    "sub-margin-x": "64",
    "sub-align-x": "center",
    "sub-color": "#FFE6E6E6",
    "sub-outline-color": "#bf000000",
    "sub-outline-size": "0.6",
    "sub-blur": "0.8",
    "sub-border-style": "outline-and-shadow",
    "sub-back-color": "#b3000000",
    "sub-shadow-offset": "1",
  });
});

test("each setting has its property: size, height, brightness, colour, edge and background", () => {
  const p = (s: Partial<typeof DEFAULT_SUBTITLES>) => subtitleProps({ ...DEFAULT_SUBTITLES, ...s }, HD);
  expect(p({ size: 1.5 })["sub-scale"]).toBe("1.5");
  expect(p({ height: 4 })["sub-pos"]).toBe("80");
  expect(p({ opacity: 0.5, color: "#ffe45c" })["sub-color"]).toBe("#80FFE45C");
  expect(p(lookStyle("outline", false))).toMatchObject({ "sub-outline-size": "1.5", "sub-shadow-offset": "0" });
  expect(p(lookStyle("boxed", false))).toMatchObject({
    "sub-border-style": "background-box",
    "sub-back-color": "#99000000",
    "sub-outline-size": "0",
  });
  expect(p({ background: "solid" })["sub-back-color"]).toBe("#ff000000");
});

test("lines sit at the higher of the viewer's height and the controls, and clear of a panel", () => {
  const at = (height: number, floor: number) => subtitleProps({ ...DEFAULT_SUBTITLES, height }, HD, floor)["sub-pos"];
  expect(at(0, 104)).toBe("91.56");
  expect(at(4, 104)).toBe("80");
  // A step is 5% of the picture, which a tall window is higher than.
  expect(subtitleProps({ ...DEFAULT_SUBTITLES, height: 2 }, { width: 720, height: 810 })["sub-pos"]).toBe("95");
  expect(subtitleProps(DEFAULT_SUBTITLES, HD, 0, 400)).toMatchObject({
    "sub-margin-x": "400",
    "sub-align-x": "center",
  });
  expect(subtitleProps(DEFAULT_SUBTITLES, { width: 720, height: 480 }, 0, 400)["sub-align-x"]).toBe("left");
});
